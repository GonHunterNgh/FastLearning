import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  IPA_MONOPHTHONGS,
  IPA_DIPHTHONGS,
  IPA_CONSONANTS,
  IPA_SECTIONS,
  ALL_IPA_PHONEMES,
  MINIMAL_PAIRS,
} from '../src/services/ipaPhonemeData.js';
import {
  CHUNKING_TOPICS,
  ALL_CHUNKS,
  getChunksByTopic,
} from '../src/services/chunkingCatalogData.js';
import {
  WORD_FAMILY_TABLE,
  extractWordFamily,
  extractDualIpa,
} from '../src/services/morphologyHelper.js';
import { sanitizeDisplayIpa } from '../src/services/termParser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');

function readFrontend(relPath) {
  return fs.readFileSync(path.join(FRONTEND_DIR, relPath), 'utf8');
}

test('IPA dataset: exact 44 sounds (12 monophthongs + 8 diphthongs + 24 consonants) with full Vietnamese cues', () => {
  assert.equal(IPA_MONOPHTHONGS.length, 12, 'Must contain exactly 12 monophthongs');
  assert.equal(IPA_DIPHTHONGS.length, 8, 'Must contain exactly 8 diphthongs');
  assert.equal(IPA_CONSONANTS.length, 24, 'Must contain exactly 24 consonants');
  assert.equal(ALL_IPA_PHONEMES.length, 44, 'Total IPA sounds must equal 44');
  assert.equal(IPA_SECTIONS.length, 3, 'Must expose 3 IPA chart sections');

  const ids = new Set();
  const symbols = new Set();
  for (const item of ALL_IPA_PHONEMES) {
    assert.ok(!ids.has(item.id), `Duplicate phoneme id: ${item.id}`);
    assert.ok(!symbols.has(item.symbol), `Duplicate phoneme symbol: ${item.symbol}`);
    ids.add(item.id);
    symbols.add(item.symbol);
    assert.ok(item.exampleWord && item.exampleWord.length > 0);
    assert.equal(item.exampleParts.join(''), item.exampleWord, `exampleParts must reconstruct ${item.exampleWord}`);
    assert.ok(item.ipa.startsWith('/') && item.ipa.endsWith('/'), `IPA must be slash-wrapped for ${item.symbol}`);
    assert.ok(item.mouthCueVi && item.mouthCueVi.length >= 10, `Missing Vietnamese mouth cue for ${item.symbol}`);
    assert.equal(item.practiceWords.length, 3, `Phoneme ${item.symbol} must have 3 practice words`);
    if (item.category === 'consonant') {
      assert.ok(
        item.voicing === 'voiceless' || item.voicing === 'voiced',
        `Consonant ${item.symbol} must specify voiceless or voiced`
      );
    }
  }
});

test('Minimal pairs: >= 24 curated Vietnamese-learner pairs with distinct words and explanations', () => {
  assert.ok(MINIMAL_PAIRS.length >= 24, `Expected >= 24 minimal pairs, got ${MINIMAL_PAIRS.length}`);
  const ids = new Set();
  for (const pair of MINIMAL_PAIRS) {
    assert.ok(!ids.has(pair.id), `Duplicate minimal pair id: ${pair.id}`);
    ids.add(pair.id);
    assert.notEqual(pair.wordA.toLowerCase(), pair.wordB.toLowerCase());
    assert.ok(pair.ipaA.startsWith('/') && pair.ipaA.endsWith('/'));
    assert.ok(pair.ipaB.startsWith('/') && pair.ipaB.endsWith('/'));
    assert.ok(pair.meaningA && pair.meaningB);
    assert.ok(pair.diffVi && pair.diffVi.length >= 15);
  }
  const contrasts = MINIMAL_PAIRS.map((p) => p.contrast).join(' | ');
  for (const required of ['/iː/ vs /ɪ/', '/θ/ vs /t/', '/ð/ vs /d/', '/ʃ/ vs /s/', '/æ/ vs /e/', '/uː/ vs /ʊ/', '/l/ vs /r/', '/v/ vs /w/', '/tʃ/ vs /ʃ/']) {
    assert.ok(contrasts.includes(required), `Missing required contrast: ${required}`);
  }
});

test('Chunking catalog: 6 topics x 8 chunks = 48 authentic entries with valid chunk structure', () => {
  assert.equal(CHUNKING_TOPICS.length, 6, 'Must have exactly 6 topics');
  assert.equal(ALL_CHUNKS.length, 48, 'Must have exactly 48 chunking entries');

  const ids = new Set();
  for (const topic of CHUNKING_TOPICS) {
    assert.equal(topic.items.length, 8, `Topic ${topic.id} must have 8 items`);
    assert.equal(getChunksByTopic(topic.id).length, 8);
    for (const item of topic.items) {
      assert.ok(!ids.has(item.id), `Duplicate chunk id: ${item.id}`);
      ids.add(item.id);
      assert.ok(item.pos === 'phrase' || item.pos === 'idiom');
      assert.ok(['B1', 'B2', 'C1'].includes(item.cefr), `Invalid CEFR ${item.cefr} on ${item.id}`);
      assert.ok(Array.isArray(item.chunks) && item.chunks.length >= 2);
      assert.ok(item.highlightIndex >= 0 && item.highlightIndex < item.chunks.length);
      assert.ok(item.exampleEn.length > item.phrase.length);
      assert.ok(item.meaningVi && item.exampleVi && item.usageNoteVi);
      assert.ok(item.ipa.startsWith('/') && item.ipa.endsWith('/'));
    }
  }
  assert.deepEqual(getChunksByTopic('non-existent'), []);
});

test('Copyright cleanliness: zero Oxford or external copyrighted audio URLs across all new files', () => {
  const files = [
    'src/services/ipaPhonemeData.js',
    'src/services/chunkingCatalogData.js',
    'src/services/morphologyHelper.js',
    'src/components/PronunciationLabView.jsx',
  ];
  const forbidden = [/\.mp3/i, /oxford/i, /oup\.com/i, /https?:\/\//i];
  for (const rel of files) {
    const content = readFrontend(rel);
    for (const re of forbidden) {
      assert.doesNotMatch(content, re, `Forbidden external/copyright pattern ${re} found in ${rel}`);
    }
  }
});

test('morphologyHelper: word family extraction covers academic roots, explicit fields, US/UK spelling, and never hallucinates', () => {
  assert.ok(WORD_FAMILY_TABLE.length >= 80, `Expected >= 80 academic families, got ${WORD_FAMILY_TABLE.length}`);

  const analyze = extractWordFamily({ word: 'analyze' });
  assert.ok(analyze.noun.includes('analysis'));
  assert.ok(analyze.verb.includes('analyze'));
  assert.ok(analyze.adj.includes('analytical'));
  assert.ok(analyze.adv.includes('analytically'));

  // US/UK spelling variant maps cleanly to the same verified family
  const analyse = extractWordFamily({ word: 'analyse' });
  assert.deepEqual(analyse, analyze);

  // Explicit entry fields merge cleanly with POS tags parsed
  const custom = extractWordFamily({
    word: 'obscurewordxyz',
    word_family: ['obscureness (n)', 'obscurely (adv)'],
    derivatives: [{ word: 'obscurer', pos: 'noun' }],
  });
  assert.deepEqual(custom.noun, ['obscureness', 'obscurer']);
  assert.deepEqual(custom.adv, ['obscurely']);
  assert.equal(custom.total, 3);

  // Unknown word with no explicit fields produces empty family (no hallucinated forms)
  const unknown = extractWordFamily({ word: 'zxqvbnml' });
  assert.equal(unknown.total, 0);
  assert.deepEqual(unknown.noun, []);
  assert.deepEqual(unknown.verb, []);
  assert.deepEqual(unknown.adj, []);
  assert.deepEqual(unknown.adv, []);

  // Dual IPA extraction & contrast note
  const dual = extractDualIpa({ word: 'schedule', ipa: '/ˈʃedjuːl/', ipa_us: '/ˈskedʒuːl/' });
  assert.equal(dual.hasDistinctPair, true);
  assert.ok(dual.contrastNoteVi.length > 0);

  const rhotic = extractDualIpa({ word: 'car', ipa: '/kɑː(r)/', ipa_us: '/kɑːr/' });
  assert.equal(rhotic.hasDistinctPair, true);
  assert.match(rhotic.contrastNoteVi, /\/r\//);

  const spellingDiff = extractDualIpa({ word: 'color', ipa: '/ˈkʌlə(r)/', ipa_us: '/ˈkʌlər/' }, 'colour');
  assert.match(spellingDiff.contrastNoteVi, /colour/);
});

test('Components & CSS: QuizFast TTS only, no raw JSX ->, DictionaryView sub-tabs, 12-dictionary.css <= 975 lines & zero !important', () => {
  const dictSrc = readFrontend('src/components/DictionaryView.jsx');
  const labSrc = readFrontend('src/components/PronunciationLabView.jsx');
  const css12 = readFrontend('src/styles/12-dictionary.css');

  // PronunciationLabView must play audio via playAudio(cleanTextForTTS(...))
  assert.match(labSrc, /import \{ playAudio \} from '\.\.\/services\/api'/);
  assert.match(labSrc, /import \{ cleanTextForTTS \} from '\.\.\/services\/termParser'/);
  assert.match(labSrc, /playAudio\(cleaned\)/);
  assert.doesNotMatch(labSrc, /->/, 'PronunciationLabView must not use raw -> arrows');

  // DictionaryView preserves sub-tabs, deep-link switch back to lookup, dual IPA & word family
  assert.match(dictSrc, /Tra từ điển/);
  assert.match(dictSrc, /Bảng 44 âm IPA & Cặp âm/);
  assert.match(dictSrc, /Cụm từ \(Chunking\)/);
  assert.match(dictSrc, /setSubView\('lookup'\)/);
  assert.match(dictSrc, /extractDualIpa/);
  assert.match(dictSrc, /extractWordFamily/);
  assert.match(dictSrc, /PronunciationLabView/);
  assert.doesNotMatch(dictSrc, /->/, 'DictionaryView must not use raw -> arrows');

  // CSS line count and zero !important (not even in comments)
  const lineCount = css12.trimEnd().split('\n').length;
  assert.ok(lineCount <= 975, `12-dictionary.css must be <= 975 lines, got ${lineCount}`);
  assert.equal(css12.toLowerCase().includes('!important'), false, '12-dictionary.css must contain zero !important');
});

test('PronunciationLabView zero-Azure human audio: 44 static IPA MP3s, human word audio for minimal pairs, empty meaning_en, randomized targetSide, no em-dash', () => {
  const labSrc = readFrontend('src/components/PronunciationLabView.jsx');

  // 1. ZERO forceAzure in PronunciationLabView; isolated phonemes use static Wikimedia MP3s, words use free human audio -> Kokoro with IPA
  assert.doesNotMatch(labSrc, /UK_IPA_VOICE_OPTIONS/);
  assert.doesNotMatch(labSrc, /bf_emma/);
  assert.doesNotMatch(labSrc, /forceAzure/);
  assert.match(labSrc, /playPhonemeAudio\(phoneme\.id\)/);
  assert.match(labSrc, /playDictionaryAudio\(cleaned,\s*\{\s*accent:\s*'uk',\s*ipa\s*\}\)/);
  assert.doesNotMatch(labSrc, / — /, 'PronunciationLabView must not use spaced em-dashes');

  const ipaPanelMatch = labSrc.match(/function IpaLabPanel[\s\S]*?^function ChunkDrillCard/m);
  assert.ok(ipaPanelMatch, 'IpaLabPanel block must be present');
  const ipaPanelSrc = ipaPanelMatch[0];
  assert.match(ipaPanelSrc, /speakIpaWord\(/, 'IpaLabPanel must play words via UK speakIpaWord');
  assert.match(ipaPanelSrc, /playPhonemeAudio\(/, 'IpaLabPanel must play isolated phonemes via playPhonemeAudio');
  assert.doesNotMatch(ipaPanelSrc, /\bspeakText\(/, 'IpaLabPanel must not bypass UK voice with bare speakText');

  const chunkSectionMatch = labSrc.match(/function ChunkDrillCard[\s\S]*$/);
  assert.ok(chunkSectionMatch, 'Chunking panels must be present');
  const chunkSectionSrc = chunkSectionMatch[0];
  assert.match(chunkSectionSrc, /\bspeakText\(/, 'Chunking mode must keep user default voice via speakText');
  assert.doesNotMatch(chunkSectionSrc, /speakIpaWord\(/, 'Chunking mode must not force UK IPA voice');

  // 2. toChunkCardEntry must NOT pollute meaning_en with Vietnamese usageNoteVi
  const chunkEntryMatch = labSrc.match(/function toChunkCardEntry[\s\S]*?^\}/m);
  assert.ok(chunkEntryMatch, 'toChunkCardEntry must be present');
  assert.match(chunkEntryMatch[0], /meaning_en:\s*''/);
  assert.match(chunkEntryMatch[0], /note_vi:\s*item\.usageNoteVi\s*\|\|\s*''/);
  assert.doesNotMatch(chunkEntryMatch[0], /meaning_en:\s*item\.usageNoteVi/);

  // 3. Minimal pairs quiz must genuinely randomize targetSide via Math.random() in React state
  assert.match(labSrc, /Math\.random\(\)\s*<\s*0\.5\s*\?\s*'A'\s*:\s*'B'/);
  assert.match(ipaPanelSrc, /useState\(\(\)\s*=>\s*pickRandomTargetSide\(\)\)/);
  assert.match(ipaPanelSrc, /setTargetSide\(pickRandomTargetSide\(\)\)/);
  assert.doesNotMatch(ipaPanelSrc, /%\s*2\s*===\s*0/, 'Must not use broken even-parity modulo formula for targetSide');
});

test('All 44 static Wikimedia IPA phoneme MP3s exist with valid headers and < 1 MB total', () => {
  const ipaDir = path.join(FRONTEND_DIR, 'public', 'audio', 'ipa');
  assert.ok(fs.existsSync(ipaDir), 'public/audio/ipa directory must exist');
  assert.ok(fs.existsSync(path.join(ipaDir, 'ATTRIBUTION.md')), 'ATTRIBUTION.md must exist');

  let totalBytes = 0;
  for (const item of ALL_IPA_PHONEMES) {
    const fp = path.join(ipaDir, `${item.id}.mp3`);
    assert.ok(fs.existsSync(fp), `Missing phoneme clip: ${item.id}.mp3`);
    const buf = fs.readFileSync(fp);
    assert.ok(buf.length > 1000, `Clip too small: ${item.id}.mp3 (${buf.length} B)`);
    const isId3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33;
    const isMpegSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
    assert.ok(isId3 || isMpegSync, `Invalid MP3 header in ${item.id}.mp3`);
    totalBytes += buf.length;
  }
  assert.ok(totalBytes < 1024 * 1024, `Total IPA clip size must be < 1 MB, got ${totalBytes} B`);
});

test('Dictionary audio & IPA repair: zero forceAzure/speechSynthesis/bf_emma, slash repair & "the" normalization', () => {
  const dictApiSrc = readFrontend('src/services/dictionaryApi.js');
  assert.doesNotMatch(dictApiSrc, /speakBrowserFallback/);
  assert.doesNotMatch(dictApiSrc, /speechSynthesis/);
  assert.doesNotMatch(dictApiSrc, /bf_emma/);
  assert.doesNotMatch(dictApiSrc, /forceAzure/);
  assert.match(dictApiSrc, /audioEngine\.playHumanWordOrKokoro\(/);
  assert.match(dictApiSrc, /audioEngine\.playStaticAudio\(/);

  // DictionaryView shows syllable chip & Cambridge reference link without forceAzure
  const dictViewSrc = readFrontend('src/components/DictionaryView.jsx');
  assert.match(dictViewSrc, /dict-syllable-chip/);
  assert.match(dictViewSrc, /dictionary\.cambridge\.org\/dictionary\/english\//);

  // extractDualIpa repairs unbalanced slashes and stressed single-schwa on "the"
  const theDual = extractDualIpa({ word: 'the', ipa: '/ðə', ipa_us: '/ˈðə/' });
  assert.deepEqual(theDual, {
    uk: '/ðə/',
    us: '/ðə/',
    hasDistinctPair: false,
    contrastNoteVi: '',
  });
  assert.equal(extractDualIpa({ word: 'the', ipa: 'ðə/', ipa_us: '/ðˈə/' }).uk, '/ðə/');
  assert.equal(extractDualIpa({ word: 'the', ipa: 'ðə/', ipa_us: '/ðˈə/' }).hasDistinctPair, false);

  // sanitizeDisplayIpa repairs unbalanced slashes & stressed schwa with or without word arg
  assert.equal(sanitizeDisplayIpa('/ðə'), '/ðə/');
  assert.equal(sanitizeDisplayIpa('ðə/'), '/ðə/');
  assert.equal(sanitizeDisplayIpa('/ðə', 'the'), '/ðə/');
  assert.equal(sanitizeDisplayIpa('/ˈðə/', 'the'), '/ðə/');
  assert.equal(sanitizeDisplayIpa('/ðˈə/', 'the'), '/ðə/');
  assert.equal(sanitizeDisplayIpa('/ˈðə/'), '/ðə/');
});

test('kokoroWorker: PCM peak normalizer + 5ms micro-fade & isolated "the" citation guard', () => {
  const workerSrc = readFrontend('src/services/kokoroWorker.js');
  assert.match(workerSrc, /bareWord === 'the'/);
  assert.match(workerSrc, /thee\./);
  assert.match(workerSrc, /normalizeKokoroPcm\(audio\.audio/);

  const sandbox = { self: {}, Math, Float32Array, setTimeout, clearTimeout };
  vm.runInNewContext(workerSrc, sandbox, { filename: 'kokoroWorker.js' });
  const normalizeKokoroPcm = sandbox.normalizeKokoroPcm;
  assert.equal(typeof normalizeKokoroPcm, 'function');

  // Peak > 0.90 is scaled down to 0.90 and fades smoothly at both ends
  const loud = new Float32Array(2400).fill(1.35);
  normalizeKokoroPcm(loud, 24000);
  assert.equal(loud[0], 0);
  assert.equal(loud[loud.length - 1], 0);
  let maxAbs = 0;
  for (let i = 0; i < loud.length; i += 1) {
    assert.ok(Math.abs(loud[i]) <= 0.95, `Sample ${i} exceeded 0.95: ${loud[i]}`);
    if (Math.abs(loud[i]) > maxAbs) maxAbs = Math.abs(loud[i]);
  }
  assert.ok(maxAbs <= 0.9001, `Expected peak scaled to <= 0.90, got ${maxAbs}`);

  // Negative peak > 0.90 also scaled properly
  const negLoud = new Float32Array(2400).fill(-1.5);
  normalizeKokoroPcm(negLoud, 24000);
  assert.equal(negLoud[0], 0);
  assert.equal(negLoud[negLoud.length - 1], 0);
  assert.ok(Math.abs(negLoud[1200] - (-0.9)) < 1e-5);

  // Quiet signal stays unscaled in the middle while edge fades smoothly
  const quiet = new Float32Array(2400).fill(0.4);
  normalizeKokoroPcm(quiet, 24000);
  assert.equal(quiet[0], 0);
  assert.equal(quiet[quiet.length - 1], 0);
  assert.ok(Math.abs(quiet[1200] - 0.4) < 1e-5);

  // Empty / tiny buffers handled safely
  const empty = new Float32Array(0);
  assert.equal(normalizeKokoroPcm(empty, 24000), empty);
  const tiny = new Float32Array([0.5, -0.5, 0.5, -0.5]);
  normalizeKokoroPcm(tiny, 24000);
  assert.equal(tiny.length, 4);

  // cambridgeIpaToKokoroPhonemes maps Cambridge dots/symbols & handles (r) per accent & POS labels
  const cambridgeIpaToKokoroPhonemes = sandbox.cambridgeIpaToKokoroPhonemes;
  assert.equal(typeof cambridgeIpaToKokoroPhonemes, 'function');
  assert.equal(cambridgeIpaToKokoroPhonemes('/əˈbæn.dən/', 'bf_emma'), 'əˈbændən.');
  assert.equal(cambridgeIpaToKokoroPhonemes('/kɑː(r)/', 'bf_emma'), 'kɑː.');
  assert.equal(cambridgeIpaToKokoroPhonemes('/kɑː(r)/', 'af_bella'), 'kɑːɹ.');
  assert.equal(cambridgeIpaToKokoroPhonemes('/ˈprez.ənt/; /prɪˈzent/', 'bf_emma'), 'ˈpɹɛzənt.');
  assert.equal(cambridgeIpaToKokoroPhonemes('/maʊθ/ (n); /maʊð/ (v)', 'bf_emma'), 'maʊθ.');
  assert.equal(cambridgeIpaToKokoroPhonemes('/maʊθ/ (n.); /maʊð/ (v.)', 'bf_emma'), 'maʊθ.');
  assert.equal(cambridgeIpaToKokoroPhonemes('/tʃeə(r)/', 'bf_emma'), 'ʧeə.');

  // isTokenSupportedByTokenizer handles string[] vocab and Map tokens_to_ids (never Array hasOwnProperty!)
  const isTokenSupportedByTokenizer = sandbox.isTokenSupportedByTokenizer;
  assert.equal(typeof isTokenSupportedByTokenizer, 'function');
  assert.equal(isTokenSupportedByTokenizer({ model: { vocab: ['ʃ', 'i', 'ː', 'p', '.'] } }, '.'), true);
  assert.equal(isTokenSupportedByTokenizer({ model: { vocab: ['ʃ', 'i', 'ː', 'p', '.'] } }, 'Z'), false);
  assert.equal(isTokenSupportedByTokenizer({ model: { tokens_to_ids: new Map([['.', 1], ['ʃ', 2]]) } }, '.'), true);
  assert.equal(isTokenSupportedByTokenizer({ model: { tokens_to_ids: new Map([['.', 1], ['ʃ', 2]]) } }, 'x'), false);
});
