import test from 'node:test';
import assert from 'node:assert/strict';
import { lemmaCandidates } from '../../extension/src/lemmatize.js';
const data = {};
let handler;
let requests = [];
let route;
globalThis.chrome = {
  runtime: { id: 'lookup-test-extension', onMessage: { addListener(fn) { handler = fn; } } },
  storage: { local: {
    async get(keys) { return Object.fromEntries([].concat(keys).map(k => [k, data[k]])); },
    async set(obj) { Object.assign(data, obj); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  } },
  contextMenus: { removeAll(cb) { cb(); }, create() {} },
};
globalThis.fetch = async (url, opts) => { requests.push(url); return route(url, opts); };
await import('../../extension/src/background.js');
function send(text) { return new Promise(resolve => handler({ type: 'LOOKUP', text }, { id: chrome.runtime.id }, resolve)); }
function sendMessage(message) { return new Promise(resolve => handler(message, { id: chrome.runtime.id }, resolve)); }
function reset() { requests = []; delete data.qfWordCache; }
const response = (status, body) => ({ status, json: async () => body });

test('single letters have dictionary candidates', () => {
  assert.deepEqual(lemmaCandidates('I'), ['i']);
  assert.deepEqual(lemmaCandidates('a'), ['a']);
});

test('B05: noun wound stays wound first, ambiguous words preserve original candidate first', () => {
  const woundCand = lemmaCandidates('wound');
  assert.equal(woundCand[0], 'wound', 'noun wound phải tra wound trước wind');
  assert.equal(woundCand[1], 'wind');

  const moreCand = lemmaCandidates('more');
  assert.equal(moreCand[0], 'more');
  assert.equal(moreCand[1], 'much');

  const mostCand = lemmaCandidates('most');
  assert.equal(mostCand[0], 'most');
  assert.equal(mostCand[1], 'much');

  const lessCand = lemmaCandidates('less');
  assert.equal(lessCand[0], 'less');
  assert.equal(lessCand[1], 'little');

  const leastCand = lemmaCandidates('least');
  assert.equal(leastCand[0], 'least');
  assert.equal(leastCand[1], 'little');

  const layCand = lemmaCandidates('lay');
  assert.equal(layCand[0], 'lay');
  assert.equal(layCand[1], 'lie');
});

test('B05: useful ordering for rode, ridden, lying, dying, analyses and no duplicate rode key', () => {
  const rodeCand = lemmaCandidates('rode');
  assert.equal(rodeCand[0], 'ride');
  assert.equal(rodeCand[1], 'rode');

  const riddenCand = lemmaCandidates('ridden');
  assert.equal(riddenCand[0], 'ride');
  assert.equal(riddenCand[1], 'ridden');

  const lyingCand = lemmaCandidates('lying');
  assert.equal(lyingCand[0], 'lie');
  assert.equal(lyingCand[1], 'lying');

  const dyingCand = lemmaCandidates('dying');
  assert.equal(dyingCand[0], 'die');
  assert.equal(dyingCand[1], 'dying');

  const analysesCand = lemmaCandidates('analyses');
  assert.equal(analysesCand[0], 'analysis');
  assert.equal(analysesCand[1], 'analyses');

  // Verify source code has no duplicate 'rode:' literal key
  import('node:fs').then(({ readFileSync }) => {
    import('node:path').then(({ default: path }) => {
      import('node:url').then(({ fileURLToPath }) => {
        const lemmatizePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'lemmatize.js');
        const src = readFileSync(lemmatizePath, 'utf8');
        const matches = src.match(/\brode\s*:/g);
        assert.equal(matches ? matches.length : 0, 1, 'Không được có duplicate rode key trong IRREGULAR_MAP');
      });
    });
  });
});
test('dictionary outage falls back to translated word, not false not-found', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(403, {}) : response(200, { responseStatus: 200, responseData: { translatedText: 'xin chào' } });
  const res = await send('hello');
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'word');
  assert.equal(res.meaningVi, 'xin chào');
  assert.equal(res.ipa, '');
  assert.equal(res.dictionaryUnavailable, true);
  assert.equal(res.audioUrl, '');
  assert.equal(res.audioFallbackUrl, '');
  assert.doesNotMatch(JSON.stringify(res), /translate\.google\.com/);
});

test('official TTS handler calls QuizFast Sonia endpoint and returns audio', async () => {
  reset();
  let ttsRequest;
  route = async (url, opts) => {
    ttsRequest = { url, opts };
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer,
    };
  };
  const res = await sendMessage({ type: 'SYNTHESIZE_TTS', text: 'hello world' });
  assert.equal(res.ok, true);
  assert.equal(res.audioDataUrl, 'data:audio/mpeg;base64,AQID');
  assert.equal(ttsRequest.url, 'https://quizfast.nntz.tech/api/tts');
  assert.equal(ttsRequest.opts.method, 'POST');
  assert.deepEqual(JSON.parse(ttsRequest.opts.body), { text: 'hello world', voice: 'en-GB-SoniaNeural' });
  assert.equal(Object.hasOwn(ttsRequest.opts.headers, 'Authorization'), false);
});

test('official TTS forwards the extension token when the account is connected', async () => {
  reset();
  data.qfToken = 'extension-token';
  let ttsRequest;
  route = async (url, opts) => {
    ttsRequest = { url, opts };
    return { ok: true, status: 200, arrayBuffer: async () => Uint8Array.from([1]).buffer };
  };
  const res = await sendMessage({ type: 'SYNTHESIZE_TTS', text: 'hello' });
  assert.equal(res.ok, true);
  assert.equal(ttsRequest.opts.headers.Authorization, 'Bearer extension-token');
  delete data.qfToken;
});

test('legacy cached Google TTS URLs are stripped before returning lookup results', async () => {
  reset();
  data.qfWordCache = {
    'w:hello': {
      ok: true,
      mode: 'word',
      term: 'hello',
      audioUrl: 'https://translate.google.com/translate_tts?q=hello',
      audioFallbackUrl: 'https://translate.google.com/translate_tts?q=hello',
    },
  };
  const res = await send('hello');
  assert.equal(res.fromCache, true);
  assert.equal(res.audioUrl, '');
  assert.equal(res.audioFallbackUrl, '');
});
test('provider outage and translation quota returns actionable error', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(500, {}) : response(200, { responseStatus: 429, responseData: { translatedText: 'QUOTA EXCEEDED' } });
  const res = await send('hello');
  assert.equal(res.ok, false);
  assert.ok(res.errorCode);
  assert.doesNotMatch(res.error, /Từ điển chưa có/);
});
test('surrounding punctuation normalizes before dictionary request and cache', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(200, [{ meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A greeting' }] }] }]) : response(200, { responseStatus: 200, responseData: { translatedText: 'xin chào' } });
  const res = await send(' “hello,” ');
  assert.equal(res.ok, true);
  assert.ok(requests[0].endsWith('/hello'));
  const count = requests.length;
  const cached = await send('hello');
  assert.equal(cached.fromCache, true);
  assert.equal(requests.length, count);
});
test('expired degraded cache retries dictionary', async () => {
  reset();
  data.qfWordCache = { 'w:hello': { ok: true, mode: 'word', meaningVi: 'old', expiresAt: Date.now() - 1 } };
  route = async url => url.includes('dictionaryapi') ? response(403, {}) : response(200, { responseStatus: 200, responseData: { translatedText: 'fresh' } });
  assert.equal((await send('hello')).meaningVi, 'fresh');
  assert.ok(requests.length > 0);
});
