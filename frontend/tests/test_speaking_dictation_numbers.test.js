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

test('CR #16: audioRecorderVad invalidates pending getUserMedia on stop() and resolves stop() promise with finalized Blob', async () => {
  let tracksStopped = 0;
  let recorderCreated = 0;
  let resolveGUM;

  class MockRecorder {
    static isTypeSupported(mime) {
      return mime === 'audio/webm';
    }
    constructor(stream, opts) {
      recorderCreated += 1;
      this.stream = stream;
      this.mimeType = opts?.mimeType || 'audio/webm';
      this.state = 'inactive';
    }
    start() {
      this.state = 'recording';
      this.onstart?.();
    }
    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      // Async flush to verify stop() awaits onstop
      setTimeout(() => {
        this.ondataavailable?.({ data: new Blob(['hello-audio'], { type: this.mimeType }) });
        this.onstop?.();
      }, 10);
    }
  }

  // Case A: stop() called while getUserMedia is still pending
  const vadPending = createAudioRecorderVad({
    getUserMedia: () => new Promise((resolve) => { resolveGUM = resolve; }),
    MediaRecorderCtor: MockRecorder,
    AudioContextCtor: null,
    createObjectURL: () => 'blob:never-created',
    revokeObjectURL: () => {},
  });
  assert.equal(vadPending.getState(), 'idle');
  const startPromise = vadPending.start();
  assert.equal(vadPending.getState(), 'starting');
  const stopWhileStarting = await vadPending.stop();
  assert.equal(stopWhileStarting, null);
  assert.equal(vadPending.getState(), 'stopped');

  resolveGUM({ getTracks: () => [{ stop() { tracksStopped += 1; } }] });
  const startedResult = await startPromise;
  assert.equal(startedResult, false);
  assert.equal(tracksStopped, 1);
  assert.equal(recorderCreated, 0);

  // Case B: stop() returns a Promise resolving to finalized { blob, url, mimeType, durationMs }
  let fakeTime = 5000;
  const vadAsync = createAudioRecorderVad({
    getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
    MediaRecorderCtor: MockRecorder,
    AudioContextCtor: null,
    now: () => fakeTime,
    createObjectURL: () => 'blob:async-1',
    revokeObjectURL: () => {},
  });
  assert.equal(await vadAsync.start(), true);
  assert.equal(vadAsync.getState(), 'recording');
  fakeTime = 6350;
  const pendingStop = vadAsync.stop();
  assert.equal(vadAsync.getState(), 'stopping');
  const finalized = await pendingStop;
  assert.equal(vadAsync.getState(), 'stopped');
  assert.equal(finalized?.url, 'blob:async-1');
  assert.equal(finalized?.durationMs, 1350);
  assert.equal(finalized?.mimeType, 'audio/webm');
  assert.ok(finalized?.blob instanceof Blob && finalized.blob.size > 0);
  vadAsync.dispose();
});

test('CR #22 #23 #24 #25 #26: visemeEngine UK /ɒ/, digits, sequential word align, timeout+abort, audio_base64 & duration_ms', async () => {
  // #22: UK /ɒ/ maps to AO (matches backend)
  assert.equal(phonemeToViseme('ɒ'), 'AO');

  // #23: digits preserved and expanded to English words
  const twoVsThree = assessPronunciationClientFallback('I have 2', 'I have 3', 'us');
  assert.ok(twoVsThree.score < 100, `Expected mismatch for 2 vs 3, got ${twoVsThree.score}`);
  const twoVsTwo = assessPronunciationClientFallback('I have 2', 'I have 2', 'us');
  assert.equal(twoVsTwo.score, 100);

  // #24: repeated words aligned sequentially (never reuse hrdWords[0])
  const thinThinOne = assessPronunciationClientFallback('thin thin', 'thin', 'us');
  assert.equal(thinThinOne.words.length, 2);
  assert.equal(thinThinOne.words.filter((w) => w.status === 'ok').length, 1);
  assert.equal(thinThinOne.words.filter((w) => w.status === 'miss').length, 1);

  const thinThinTwo = assessPronunciationClientFallback('thin thin', 'thin thin', 'us');
  assert.equal(thinThinTwo.words.filter((w) => w.status === 'ok').length, 2);

  // #25 + #26: payload sends audio_base64, omits duration_ms when null, timeout falls back, caller abort rethrows
  const origFetch = globalThis.fetch;
  try {
    let capturedBody = null;
    globalThis.fetch = async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({
          score: 91,
          engine: 'openpronounce_wav2vec2',
          words: [{ word: 'thin', status: 'ok', expected_ipa: '/θɪn/', heard_ipa: '', confidence: 0.91, phonemes: [], visemes: ['TH', 'IH', 'N'] }],
          coaching_tips_vi: [],
        }),
      };
    };

    const sampleBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' });
    const withAudio = await assessPronunciation({
      expectedText: 'thin',
      spokenTranscript: 'thin',
      accent: 'en-US',
      durationMs: null,
      audioBlob: sampleBlob,
    });
    assert.equal(withAudio.engine, 'openpronounce_wav2vec2');
    assert.equal(capturedBody.audio_base64, 'AQIDBA==');
    assert.equal('duration_ms' in capturedBody, false);

    // Passing 0 must also omit duration_ms
    await assessPronunciation({
      expectedText: 'thin',
      spokenTranscript: 'thin',
      durationMs: 0,
    });
    assert.equal('duration_ms' in capturedBody, false);
    assert.equal('audio_base64' in capturedBody, false);

    // Passing positive duration_ms sends it
    await assessPronunciation({
      expectedText: 'thin',
      spokenTranscript: 'thin',
      durationMs: 842.4,
    });
    assert.equal(capturedBody.duration_ms, 842);

    // Hanging res.json() triggers internal timeout -> falls back
    globalThis.fetch = async () => ({
      ok: true,
      json: () => new Promise(() => {}),
    });
    const timedOutRes = await assessPronunciation({
      expectedText: 'thin',
      spokenTranscript: 'tin',
      timeoutMs: 30,
    });
    assert.equal(timedOutRes.engine, 'client_fallback');

    // Caller abort rethrows instead of running offline fallback
    const callerController = new AbortController();
    globalThis.fetch = async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
    const pendingAbort = assessPronunciation({
      expectedText: 'thin',
      spokenTranscript: 'tin',
      signal: callerController.signal,
      timeoutMs: 5000,
    });
    callerController.abort();
    await assert.rejects(pendingAbort, (err) => err?.name === 'AbortError');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('CR #21: spellingEngine supports ambiguous contractions for would/had and is/has', () => {
  const hadCase = evaluateSentenceDictation("I'd gone home.", 'I had gone home.');
  assert.equal(hadCase.accuracy, 100);
  assert.equal(hadCase.exactMatch, true);
  assert.equal(hadCase.passed, true);

  const wouldCase = evaluateSentenceDictation("I'd go home.", 'I would go home.');
  assert.equal(wouldCase.accuracy, 100);
  assert.equal(wouldCase.exactMatch, true);

  const selfCase = evaluateSentenceDictation("I'd gone home.", "I'd gone home.");
  assert.equal(selfCase.accuracy, 100);
  assert.equal(selfCase.exactMatch, true);

  const hasCase = evaluateSentenceDictation("She's left early.", 'She has left early.');
  assert.equal(hasCase.accuracy, 100);
  assert.equal(hasCase.exactMatch, true);

  const isCase = evaluateSentenceDictation("She's happy today.", 'She is happy today.');
  assert.equal(isCase.accuracy, 100);
  assert.equal(isCase.exactMatch, true);
});

test('CR #17 #18 #19 #20: numbersDrillEngine slash dates, decimal/minus preservation, currency mismatch & plain decimals', () => {
  // #17: all 4 slash combinations for day=3, month=1
  const dateItem = {
    category: 'dates',
    spokenText: 'the third of January',
    canonicalDisplay: '03/01',
    acceptedAnswers: ['03/01', '3/01', '03/1', '3/1', 'January 3'],
  };
  for (const ans of ['03/01', '3/1', '3/01', '03/1']) {
    assert.equal(checkNumbersDrillAnswer(dateItem, ans).isCorrect, true, `Expected ${ans} to match 03/01`);
  }
  assert.equal(checkNumbersDrillAnswer(dateItem, '01/03').isCorrect, false);

  // #18: never strip decimal points or minus signs
  const pctItem = {
    category: 'percent',
    subtype: 'percentage',
    spokenText: 'thirty-seven point five percent',
    canonicalDisplay: '37.5%',
    acceptedAnswers: ['37.5%', '37.5'],
  };
  assert.equal(checkNumbersDrillAnswer(pctItem, '375%').isCorrect, false);
  assert.equal(checkNumbersDrillAnswer(pctItem, '37.5%').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(pctItem, '37.5').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(pctItem, '-37.5%').isCorrect, false);

  const plainPos = {
    category: 'percent',
    subtype: 'decimal',
    spokenText: 'fifteen',
    canonicalDisplay: '15',
    acceptedAnswers: ['15'],
  };
  assert.equal(checkNumbersDrillAnswer(plainPos, '-15').isCorrect, false);

  // #19: currency mismatch rejection + decimal preservation on prices
  const usdPrice = {
    category: 'prices',
    spokenText: 'fourteen dollars and fifty cents',
    canonicalDisplay: '$14.50',
    acceptedAnswers: ['$14.50', '14.50', '14.5'],
  };
  assert.equal(checkNumbersDrillAnswer(usdPrice, '$14.50').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(usdPrice, '14.50').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(usdPrice, '14.50 usd').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(usdPrice, '1450').isCorrect, false);
  assert.equal(checkNumbersDrillAnswer(usdPrice, '£14.50').isCorrect, false);
  assert.equal(checkNumbersDrillAnswer(usdPrice, '€14.50').isCorrect, false);
  assert.equal(checkNumbersDrillAnswer(usdPrice, '14.50 gbp').isCorrect, false);
  assert.equal(checkNumbersDrillAnswer(usdPrice, '-14.50').isCorrect, false);

  // #20: plain decimal in category 'percent' rejects trailing '%'
  const decItem = {
    category: 'percent',
    subtype: 'decimal',
    spokenText: 'thirty-seven point five nine',
    canonicalDisplay: '37.59',
    acceptedAnswers: ['37.59'],
  };
  assert.equal(checkNumbersDrillAnswer(decItem, '37.59').isCorrect, true);
  assert.equal(checkNumbersDrillAnswer(decItem, '37.59%').isCorrect, false);
});

test('CR #10 #11 #12 #13 #14 #15 + Additional #4 #5: component source contracts & CSS wrapping', () => {
  const shadowingSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/ShadowingMode.jsx'), 'utf8');
  assert.match(shadowingSrc, /preserveVadStopping/);
  assert.match(shadowingSrc, /isVadActive/);
  assert.match(shadowingSrc, /isListening && isVadActive/);
  assert.match(shadowingSrc, /audioBlob/);
  assert.match(shadowingSrc, /userAudioRef\.current !== audio/);

  const spellingSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/SpellingMode.jsx'), 'utf8');
  assert.match(spellingSrc, /evaluateSentenceDictation\(item\.spokenSentence,\s*sentenceInput\)/);
  assert.match(spellingSrc, /playbackTokenRef/);

  const visemeCardSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/VisemeMouthCard.jsx'), 'utf8');
  assert.match(visemeCardSrc, /\}, \[wordResult, clearAnimTimer\]\);/);

  const css = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/styles/04-study-controls-and-modals.css'), 'utf8');
  assert.match(css, /\.viseme-word-chip\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.viseme-word-title\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/);
});
