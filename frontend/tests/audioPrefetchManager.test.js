import { test } from 'node:test';
import assert from 'node:assert/strict';

const fetchCalls = [];

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
});

Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  writable: true,
  value: async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: false, status: 503 };
  },
});

const { AudioPrefetchManager } = await import('../src/services/audioPrefetchManager.js');

// Đếm số lần tải trước qua request POST /api/tts/prefetch (không dùng counter trong prod)
const prefetchReqs = () => fetchCalls.filter((c) => c.url === '/api/tts/prefetch');

test('getState có đủ field trạng thái', () => {
  const mgr = new AudioPrefetchManager();
  const st = mgr.getState();
  for (const key of ['activeVoice', 'currentIndex', 'isTrialMode', 'trialBaseIndex', 'cardCount']) {
    assert.ok(key in st, `getState() thiếu field ${key}`);
  }
});

test('prefetchCardsNow với mảng rỗng / toàn null không gửi request prefetch', () => {
  fetchCalls.length = 0;
  const mgr = new AudioPrefetchManager();
  mgr.prefetchCardsNow([]);
  mgr.prefetchCardsNow(null);
  mgr.prefetchCardsNow([null, undefined]);
  assert.equal(prefetchReqs().length, 0);
});

test('prefetchCardsNow gửi đúng 1 request với words các thẻ chỉ định', async (t) => {
  fetchCalls.length = 0;
  t.mock.method(globalThis.localStorage, 'getItem', (k) => (k === 'quizfast_token_v1' ? 'mock_token' : null));
  const mgr = new AudioPrefetchManager();
  const cards = [
    { id: 'c1', term: 'zebra-crossing (n)\nWait at the zebra crossing.' },
    { id: 'c2', term: 'quokka (n)', example: 'A quokka looks always smiling.' },
    null,
  ];
  mgr.prefetchCardsNow(cards);

  const reqs = prefetchReqs();
  assert.equal(reqs.length, 1, 'phải có đúng 1 call POST /api/tts/prefetch');
  assert.deepEqual(reqs[0].body.words, [
    'zebra-crossing',
    'Wait at the zebra crossing.',
    'quokka',
    'A quokka looks always smiling.',
  ]);
  assert.equal(reqs[0].body.voice, mgr.getState().activeVoice);
});

test('gọi 2 lần liên tiếp -> 2 request, không đụng đ.cards hay currentIndex', (t) => {
  t.mock.method(globalThis.localStorage, 'getItem', (k) => (k === 'quizfast_token_v1' ? 'mock_token' : null));
  const mgr = new AudioPrefetchManager();
  mgr.setCards([{ term: 'alpha (n)' }, { term: 'beta (n)' }]);
  assert.equal(mgr.getState().currentIndex, 0);
  fetchCalls.length = 0;
  mgr.prefetchCardsNow([{ term: 'gamma (n)' }]);
  mgr.prefetchCardsNow([{ term: 'delta (n)' }]);
  const st = mgr.getState();
  assert.equal(prefetchReqs().length, 2);
  assert.equal(st.cardCount, 2);
  assert.equal(st.currentIndex, 0);
});

test('prewarmAudio kích hoạt resume và silent buffer khi có AudioContext', async () => {
  let resumed = false;
  let bufferCreated = false;
  let sourceStarted = false;

  class MockAudioContext {
    constructor() {
      this.state = 'suspended';
      this.sampleRate = 44100;
      this.destination = {};
    }
    async resume() {
      resumed = true;
      this.state = 'running';
    }
    createBuffer(channels, length, rate) {
      bufferCreated = true;
      return { channels, length, rate };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => {
          sourceStarted = true;
        },
      };
    }
  }

  globalThis.window = {
    AudioContext: MockAudioContext,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const { prewarmAudio } = await import('../src/services/api.js');
  const ctx = prewarmAudio();
  assert.ok(ctx);
  assert.equal(resumed, true);
  assert.equal(bufferCreated, true);
  assert.equal(sourceStarted, true);
});

