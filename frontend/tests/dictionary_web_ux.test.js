import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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

test('DictionaryView.jsx: heteronym notice requires >1 distinct POS, register is localized, US example audio, POS-aware clean card save, no scary AI copy', () => {
  const src = readFileSync(dictViewPath, 'utf8');
  // 1. Heteronym hint must only show when >1 distinct POS exists
  assert.match(src, /isHeteronym\(primary\.word\)\s*&&\s*new Set\(result\.entries\.map\(\(e\)\s*=>\s*e\.pos\)\.filter\(Boolean\)\)\.size\s*>\s*1/);
  // 2. No dev/scary AI copy or redundant badges shown to regular learners
  assert.doesNotMatch(src, /AI \(chưa duyệt\)/);
  assert.doesNotMatch(src, /Nội dung AI chưa kiểm duyệt/);
  assert.doesNotMatch(src, /đã làm giàu ví dụ/);
  assert.doesNotMatch(src, /Chuẩn từ điển/);
  assert.doesNotMatch(src, /Họ từ \(Word Family\)/);
  assert.doesNotMatch(src, /Cambridge ↗/);
  // 3. Register pill mapped to Vietnamese labels (including offensive/vulgar)
  assert.match(src, /REGISTER_LABELS/);
  assert.match(src, /Trang trọng/);
  assert.match(src, /Thô tục/);
  // 4. Example audio defaults to US accent, secondary UK IPA button stays UK
  assert.match(src, /playDictionaryAudio\(sense\.example_en,\s*\{\s*accent:\s*'us'\s*\}\)/);
  assert.match(src, /playDictionaryAudio\(entry\.word,\s*\{\s*accent:\s*'uk',\s*lemmaId:\s*entry\.lemma_id/);
  // 5. Saved cards store clean headword AND share POS-aware dedup helper between single & batch save
  assert.doesNotMatch(src, /const termText = entry\.pos \? `\$\{entry\.word\} \(\$\{entry\.pos\}\)` : entry\.word;/);
  assert.match(src, /isDuplicateDictionaryCard\(/);
  // 6. selectedSetId resets when selected set is removed from sets (string-normalized comparison)
  assert.match(src, /sets\.some\(\(s\)\s*=>\s*String\(s\.id\)\s*===\s*String\(selectedSetId\)\)/);
});

test('isDuplicateDictionaryCard: blocks missing-POS legacy card and allows distinct POS of same word', async () => {
  const { isDuplicateDictionaryCard } = await import(`../src/services/dictionaryApi.js?dedup=${Date.now()}`);
  assert.equal(typeof isDuplicateDictionaryCard, 'function');
  // Existing card without POS blocks saving same word with POS
  assert.equal(isDuplicateDictionaryCard([{ term: 'book', pos: '' }], { word: 'book', pos: 'v' }), true);
  // Existing card with POS 'n' allows saving same word with POS 'v'
  assert.equal(isDuplicateDictionaryCard([{ term: 'book', pos: 'n' }], { word: 'book', pos: 'v' }), false);
  // Existing card with POS 'v' blocks saving same word with POS 'v' or without POS
  assert.equal(isDuplicateDictionaryCard([{ term: 'book', pos: 'v' }], { word: 'book', pos: 'v' }), true);
  assert.equal(isDuplicateDictionaryCard([{ term: 'book', pos: 'v' }], { word: 'book', pos: '' }), true);
  // Legacy format "record (v)" blocks saving record (v) but allows record (n)
  assert.equal(isDuplicateDictionaryCard([{ term: 'record (v)', pos: '' }], { word: 'record', pos: 'v' }), true);
  assert.equal(isDuplicateDictionaryCard([{ term: 'record (v)', pos: '' }], { word: 'record', pos: 'n' }), false);
  // POS alias normalization ("verb"/"v." == "v", "noun" == "n")
  assert.equal(isDuplicateDictionaryCard([{ term: 'record', pos: 'verb' }], { word: 'record', pos: 'v' }), true);
  assert.equal(isDuplicateDictionaryCard([{ term: 'record', pos: 'v.' }], { word: 'record', pos: 'v' }), true);
  assert.equal(isDuplicateDictionaryCard([{ term: 'record (verb)', pos: '' }], { word: 'record', pos: 'v' }), true);
  // Non-POS parenthetical disambiguators like "bank (river)" are NOT treated as POS tags
  assert.equal(isDuplicateDictionaryCard([{ term: 'bank (river)', pos: '' }], { word: 'bank', pos: 'n' }), false);
});

test('quizfast-extension.zip contents (manifest + README + src/*) match extension/ source hashes', () => {
  const extDir = path.join(__dirname, '..', '..', 'extension');
  const zipPath = path.join(__dirname, '..', 'public', 'extension', 'quizfast-extension.zip');
  const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

  const filesToCheck = [
    'manifest.json',
    'README.md',
    ...readdirSync(path.join(extDir, 'src'))
      .filter((f) => /\.(js|html|css|json)$/.test(f))
      .map((f) => `src/${f}`),
  ];

  for (const rel of filesToCheck) {
    const diskBuf = readFileSync(path.join(extDir, rel));
    const zipBuf = execFileSync('unzip', ['-p', zipPath, rel]);
    assert.equal(sha256(zipBuf), sha256(diskBuf), `zip entry ${rel} must match extension/${rel}`);
  }
});

test('dictionaryApi.js: no dead playSeq variable left unused', () => {
  const src = readFileSync(dictApiPath, 'utf8');
  assert.doesNotMatch(src, /\blet\s+playSeq\s*=/);
});

test('CommandPaletteModal.jsx: dictionary direct item uses user-friendly subtitle instead of raw encoded URL', () => {
  const src = readFileSync(cmdPalettePath, 'utf8');
  assert.doesNotMatch(src, /Mở trang từ điển \/tu-dien\/\$\{encodeURIComponent/);
});
