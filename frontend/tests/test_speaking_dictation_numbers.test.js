import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CMU39_VISEMES,
  getVisemeDescriptor,
  phonemeToViseme,
  ipaToPhonemes,
  textToPhonemesAndVisemes,
  assessPronunciationClientFallback,
  assessPronunciation,
} from '../src/services/visemeEngine.js';
import {
  computeRmsLevel,
  pickSupportedAudioMimeType,
  createAudioRecorderVad,
  revokeRecordingUrl,
} from '../src/services/audioRecorderVad.js';
import { evaluateSentenceDictation } from '../src/services/spellingEngine.js';
import {
  NUMBERS_DRILL_CATEGORIES,
  generateNumbersDrillRound,
  checkNumbersDrillAnswer,
  ordinalSuffix,
  numberToWords,
} from '../src/services/numbersDrillEngine.js';
import { normalizeAccentCode } from '../src/services/shadowingEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('visemeEngine: covers all CMU39 visemes with Vietnamese mouth cues', () => {
  const required = [
    'P', 'B', 'M', 'F', 'V', 'TH', 'DH', 'T', 'D', 'N', 'S', 'Z',
    'SH', 'ZH', 'CH', 'JH', 'K', 'G', 'NG', 'L', 'R', 'W', 'Y', 'H', 'HH',
    'IY', 'IH', 'EH', 'AE', 'AA', 'AO', 'AH', 'ER', 'UW', 'UH',
    'EY', 'AY', 'OY', 'OW', 'AW', 'REST',
  ];
  for (const code of required) {
    assert.ok(CMU39_VISEMES[code], `Missing viseme code ${code}`);
    const desc = getVisemeDescriptor(code);
    assert.ok(desc.labelVi.length > 5, `Viseme ${code} must have Vietnamese cue`);
    assert.equal(typeof desc.jawOpen, 'number');
  }
  assert.equal(phonemeToViseme('θ'), 'TH');
  assert.equal(phonemeToViseme('ð'), 'DH');
  assert.equal(phonemeToViseme('iː'), 'IY');
  assert.equal(phonemeToViseme('tʃ'), 'CH');
  assert.equal(phonemeToViseme('dʒ'), 'JH');
  assert.deepEqual(ipaToPhonemes('/θɪŋk/'), ['θ', 'ɪ', 'ŋ', 'k']);
  assert.deepEqual(ipaToPhonemes('/tʃeə/'), ['tʃ', 'eə']);
});

test('visemeEngine: client fallback detects exact match and Vietnamese near-miss pairs', () => {
  const exact = assessPronunciationClientFallback('sheep', 'sheep', 'us');
  assert.equal(exact.engine, 'client_fallback');
  assert.equal(exact.score, 100);
  assert.equal(exact.words[0].status, 'ok');

  const thinTin = assessPronunciationClientFallback('thin', 'tin', 'us');
  assert.equal(thinTin.words[0].status, 'approx');
  assert.ok(thinTin.score > 40 && thinTin.score < 100);
  assert.ok(thinTin.coaching_tips_vi.some((t) => t.includes('răng') || t.includes('lưỡi')));

  const sheepShip = assessPronunciationClientFallback('sheep', 'ship', 'uk');
  assert.equal(sheepShip.words[0].status, 'approx');
  assert.ok(sheepShip.words[0].phonemes.some((p) => p.status === 'approx'));

  const uk = textToPhonemesAndVisemes('hello', 'uk');
  assert.ok(uk.ipa_text.includes('əʊ'));
});

test('visemeEngine: assessPronunciation uses backend payload and falls back on non-200', async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        score: 92,
        engine: 'phoneme_aligner',
        expected_ipa: '/θɪn/',
        heard_ipa: '/θɪn/',
        phoneme_error_rate: 0.05,
        word_error_rate: 0,
        words: [{ word: 'thin', status: 'ok', expected_ipa: '/θɪn/', heard_ipa: '/θɪn/', confidence: 0.95, phonemes: [], visemes: ['TH', 'IH', 'N'] }],
        coaching_tips_vi: [],
      }),
    });
    const okRes = await assessPronunciation({ expectedText: 'thin', spokenTranscript: 'thin', accent: 'en-GB' });
    assert.equal(okRes.engine, 'phoneme_aligner');
    assert.equal(okRes.score, 92);

    globalThis.fetch = async () => ({ ok: false, status: 503 });
    const fbRes = await assessPronunciation({ expectedText: 'thin', spokenTranscript: 'tin', accent: 'en-US' });
    assert.equal(fbRes.engine, 'client_fallback');
    assert.equal(fbRes.words[0].status, 'approx');
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(normalizeAccentCode('en-GB'), 'uk');
  assert.equal(normalizeAccentCode('en-US'), 'us');
});

test('audioRecorderVad: MIME selection, RMS level, start-in-onstart, silence stop & full cleanup', async () => {
  class MockRecorder {
    static isTypeSupported(mime) {
      return mime === 'audio/mp4';
    }
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts?.mimeType || '';
      this.state = 'inactive';
    }
    start() {
      this.state = 'recording';
      this.onstart?.();
    }
    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['abc'], { type: this.mimeType || 'audio/mp4' }) });
      this.onstop?.();
    }
  }

  assert.equal(pickSupportedAudioMimeType(MockRecorder), 'audio/mp4');
  assert.equal(computeRmsLevel(new Uint8Array(64).fill(128)), 0);
  assert.ok(computeRmsLevel(new Uint8Array(64).fill(200)) > 50);

  let tracksStopped = 0;
  let ctxClosed = 0;
  let revoked = [];
  let fakeTime = 1000;
  let sampleValue = 128;
  let silenceTriggered = false;
  let completed = null;
  const rafQueue = [];

  class MockAudioContext {
    constructor() {
      this.state = 'running';
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    createAnalyser() {
      return {
        fftSize: 0,
        frequencyBinCount: 16,
        getByteTimeDomainData(arr) {
          arr.fill(sampleValue);
        },
      };
    }
    close() {
      ctxClosed += 1;
    }
  }

  const vad = createAudioRecorderVad({
    silenceMs: 1800,
    speechThreshold: 10,
    maxDurationMs: 20000,
    getUserMedia: async () => ({
      getTracks: () => [{ stop() { tracksStopped += 1; } }],
    }),
    MediaRecorderCtor: MockRecorder,
    AudioContextCtor: MockAudioContext,
    now: () => fakeTime,
    raf: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    caf: () => {},
    createObjectURL: () => 'blob:mock-1',
    revokeObjectURL: (u) => revoked.push(u),
    onSilenceStop: () => {
      silenceTriggered = true;
    },
    onComplete: (rec) => {
      completed = rec;
    },
  });

  const started = await vad.start();
  assert.equal(started, true);
  assert.equal(vad.isRecording(), true);
  assert.equal(vad.getMimeType(), 'audio/mp4');

  // Tick 1: speech detected
  sampleValue = 210;
  fakeTime = 1200;
  rafQueue.shift()();

  // Tick 2: silence just started (1000ms < 1800ms) -> still recording
  sampleValue = 128;
  fakeTime = 2200;
  rafQueue.shift()();
  assert.equal(silenceTriggered, false);
  assert.equal(vad.isRecording(), true);

  // Tick 3: silence >= 1800ms -> auto-stop
  fakeTime = 3100;
  rafQueue.shift()();
  assert.equal(silenceTriggered, true);
  assert.equal(vad.isRecording(), false);
  assert.equal(completed?.url, 'blob:mock-1');
  assert.equal(completed?.durationMs, 2100);
  assert.equal(tracksStopped, 1);
  assert.equal(ctxClosed, 1);

  vad.dispose();
  assert.deepEqual(revoked, ['blob:mock-1']);

  const manualRevoke = [];
  revokeRecordingUrl('blob:extra', (u) => manualRevoke.push(u));
  assert.deepEqual(manualRevoke, ['blob:extra']);
});

test('spellingEngine: evaluateSentenceDictation handles contractions, typos, misses & 85% pass threshold', () => {
  const exact = evaluateSentenceDictation("They don't abandon hope.", 'they do not abandon hope');
  assert.equal(exact.accuracy, 100);
  assert.equal(exact.passed, true);
  assert.equal(exact.exactMatch, true);
  assert.ok(exact.tokens.every((t) => t.status === 'exact'));

  const typo = evaluateSentenceDictation('She adapts quickly to every situation.', 'She adpts quickly to every situation.');
  assert.equal(typo.typoCount, 1);
  assert.equal(typo.tokens[1].status, 'typo');
  assert.ok(typo.accuracy >= 85 && typo.accuracy < 100);
  assert.equal(typo.passed, true);

  const missing = evaluateSentenceDictation('We need to finish this report today.', 'We need today');
  assert.equal(missing.passed, false);
  assert.ok(missing.tokens.some((t) => t.status === 'miss'));
});

test('numbersDrillEngine: generates all 5 categories with British double/triple/oh and flexible matching', () => {
  const rng = makeSeededRng(12345);
  assert.equal(NUMBERS_DRILL_CATEGORIES.length, 6);
  assert.equal(ordinalSuffix(21), '21st');
  assert.equal(ordinalSuffix(22), '22nd');
  assert.equal(ordinalSuffix(23), '23rd');
  assert.equal(ordinalSuffix(11), '11th');
  assert.equal(numberToWords(42), 'forty-two');

  const round = generateNumbersDrillRound({ category: 'all', count: 10, rng });
  assert.equal(round.length, 10);
  const cats = new Set(round.map((i) => i.category));
  assert.deepEqual([...cats].sort(), ['dates', 'percent', 'phones', 'prices', 'time_ordinal']);

  // Prices flexible matching
  const priceItem = {
    category: 'prices',
    spokenText: 'fourteen dollars and fifty cents',
    canonicalDisplay: '$14.50',
    acceptedAnswers: ['$14.50', '14.50', '14.5'],
  };
  assert.equal(checkNumbersDrillAnswer(priceItem, '$14.50').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(priceItem, '14.50').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(priceItem, '14.5').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(priceItem, '19.00').isCorrect, false);

  // British phone number matching
  const phoneItem = {
    category: 'phones',
    spokenText: 'oh nine one four, double three eight, two oh seven',
    canonicalDisplay: '0914 338 207',
    acceptedAnswers: ['0914338207', '0914 338 207'],
  };
  assert.equal(checkNumbersDrillAnswer(phoneItem, '0914338207').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(phoneItem, '0914-338-207').isCorrect, true);

  // Percent flexible matching
  const pctItem = {
    category: 'percent',
    spokenText: 'thirty-seven point five percent',
    canonicalDisplay: '37.5%',
    acceptedAnswers: ['37.5%', '37.5'],
  };
  assert.equal(checkNumbersDrillAnswer(pctItem, '37.5%').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(pctItem, '37.5').isCorrect, true);

  // Dates matching
  const dateItem = {
    category: 'dates',
    spokenText: 'the twenty-third of November',
    canonicalDisplay: '23/11',
    acceptedAnswers: ['23/11', 'Nov 23', 'November 23rd'],
  };
  assert.equal(checkNumbersDrillAnswer(dateItem, 'Nov 23').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(dateItem, 'november 23rd').isCorrect, true);

  // Ensure generated phone rounds actually contain British phrasing cues
  const phoneRound = generateNumbersDrillRound({ category: 'phones', count: 10, rng: makeSeededRng(7) });
  assert.ok(phoneRound.some((p) => /\b(double|triple|oh)\b/.test(p.spokenText)));
});

test('CSS & component hygiene: 04-study-controls-and-modals.css <= 970 lines and zero added !important', () => {
  const cssPath = path.join(FRONTEND_ROOT, 'src/styles/04-study-controls-and-modals.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const lines = css.split('\n').length - (css.endsWith('\n') ? 1 : 0);
  assert.ok(lines <= 970, `Expected <= 970 lines in 04-study-controls-and-modals.css, got ${lines}`);

  // Only the 3 pre-existing occurrences (2 declarations + 1 comment on line 495) may remain
  const matches = css.match(/!important/g) || [];
  assert.equal(matches.length, 3, `Expected exactly 3 pre-existing !important occurrences, got ${matches.length}`);

  const shadowingSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/ShadowingMode.jsx'), 'utf8');
  assert.match(shadowingSrc, /createAudioRecorderVad/);
  assert.match(shadowingSrc, /VisemeMouthCard/);
  assert.match(shadowingSrc, /Nghe lại giọng mình/);
  assert.doesNotMatch(shadowingSrc, /->/);

  const spellingSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/SpellingMode.jsx'), 'utf8');
  assert.match(spellingSrc, /Chép câu/);
  assert.match(spellingSrc, /Nghe số liệu/);
  assert.match(spellingSrc, /evaluateSentenceDictation/);
  assert.match(spellingSrc, /generateNumbersDrillRound/);
  assert.doesNotMatch(spellingSrc, /->/);
});
