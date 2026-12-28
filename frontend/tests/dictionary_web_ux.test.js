import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictViewPath = path.join(__dirname, '..', 'src', 'components', 'DictionaryView.jsx');
const dictApiPath = path.join(__dirname, '..', 'src', 'services', 'dictionaryApi.js');
const cmdPalettePath = path.join(__dirname, '..', 'src', 'components', 'CommandPaletteModal.jsx');

test('dictionaryApi: does NOT cache degraded lookup results across calls, caches stable hits', async () => {
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;
  let degradedMode = true;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        found: true,
        term: 'flakyword',
        degraded: degradedMode,
        entries: [{ word: 'flakyword', meaning_vi: degradedMode ? 'tạm' : 'chuẩn' }],
      }),
    };
  };

  try {
    const { lookupDictionaryWord } = await import(`../src/services/dictionaryApi.js?t=${Date.now()}`);
    const r1 = await lookupDictionaryWord('flakyword');
    assert.equal(r1.degraded, true);
    assert.equal(fetchCalls, 1);

    // Degraded response must NOT stick in session LRU cache
    degradedMode = false;
    const r2 = await lookupDictionaryWord('flakyword');
    assert.equal(fetchCalls, 2, 'degraded lookup must not be cached permanently');
    assert.equal(r2.degraded, false);

    // Stable response SHOULD be cached
    const r3 = await lookupDictionaryWord('flakyword');
    assert.equal(fetchCalls, 2, 'non-degraded lookup should hit cache');
    assert.equal(r3.entries[0].meaning_vi, 'chuẩn');
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = prevFetch;
  }
});

test('DictionaryView.jsx: heteronym notice requires >1 entry, register is localized, US example audio, clean card save, no scary AI copy', () => {
  const src = readFileSync(dictViewPath, 'utf8');
  // 1. Heteronym hint must only show when multiple senses actually exist
  assert.match(src, /isHeteronym\(primary\.word\)\s*&&\s*result\.entries\.length\s*>\s*1/);
  // 2. No dev/scary AI copy shown to regular learners
  assert.doesNotMatch(src, /AI \(chưa duyệt\)/);
  assert.doesNotMatch(src, /Nội dung AI chưa kiểm duyệt/);
  assert.doesNotMatch(src, /đã làm giàu ví dụ/);
  // 3. Register pill mapped to Vietnamese labels
  assert.match(src, /REGISTER_LABELS/);
  assert.match(src, /Trang trọng/);
  // 4. Example audio defaults to US accent (matching US-first policy)
  assert.match(src, /playDictionaryAudio\(entry\.example_en,\s*\{\s*accent:\s*'us'\s*\}\)/);
  // 5. Saved cards store clean headword (without appending " (pos)" to term) and deduplicate legacy format too
  assert.doesNotMatch(src, /const termText = entry\.pos \? `\$\{entry\.word\} \(\$\{entry\.pos\}\)` : entry\.word;/);
  // 6. selectedSetId resets when selected set is removed from sets
  assert.match(src, /sets\.some\(\(s\)\s*=>\s*s\.id\s*===\s*selectedSetId\)/);
});

test('dictionaryApi.js: no dead playSeq variable left unused', () => {
  const src = readFileSync(dictApiPath, 'utf8');
  assert.doesNotMatch(src, /\blet\s+playSeq\s*=/);
});

test('CommandPaletteModal.jsx: dictionary direct item uses user-friendly subtitle instead of raw encoded URL', () => {
  const src = readFileSync(cmdPalettePath, 'utf8');
  assert.doesNotMatch(src, /Mở trang từ điển \/tu-dien\/\$\{encodeURIComponent/);
});
