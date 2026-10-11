import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
});

const { AudioEngine, audioEngine } = await import('../src/services/audioEngine.js');

test('AudioEngine khởi tạo với giọng mặc định và cache LRU 60 phần tử', () => {
  const engine = new AudioEngine();
  const state = engine.getState();
  assert.equal(typeof state.activeVoice, 'string');
  assert.equal(state.cacheSize, 0);
  assert.equal(state.maxCacheSize, 60);
});

test('AudioEngine.extractWords bóc tách đúng Clean Text và Example', () => {
  const engine = new AudioEngine();
  const card = { term: 'abandon (v)\nNever abandon your dreams.', example: '' };
  const words = engine.extractWords(card);
  assert.deepEqual(words, ['abandon', 'Never abandon your dreams.']);
});

test('AudioEngine.extractWords loại bỏ thẻ rỗng và trùng lặp', () => {
  const engine = new AudioEngine();
  const cards = [
    { term: 'apple (n)' },
    { term: 'apple (n)' },
    null,
    { term: '' },
  ];
  const words = engine.extractWordsForCards(cards);
  assert.deepEqual(words, ['apple']);
});

test('prefetchCardsNow gửi đúng request tới /api/tts/prefetch', async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, json: async () => ({ status: 'ok' }) };
  };

  const engine = new AudioEngine();
  const cards = [{ term: 'galaxy (n)\nThe Milky Way is a galaxy.' }];
  await engine.prefetchCardsNow(cards);

  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/tts/prefetch');
  assert.deepEqual(fetchCalls[0].body.words, ['galaxy', 'The Milky Way is a galaxy.']);
  assert.equal(fetchCalls[0].body.voice, engine.getVoice());
});

test('onCardChange trượt cửa sổ 10 từ và thoát trial mode sau 2 thẻ', async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, json: async () => ({ status: 'ok' }) };
  };

  const engine = new AudioEngine();
  const mockCards = Array.from({ length: 20 }, (_, i) => ({ term: `word${i} (n)` }));
  engine.setCards(mockCards);
  assert.equal(fetchCalls.length, 1, 'setCards phải prefetch 10 từ đầu');

  fetchCalls.length = 0;
  engine.onVoiceChanged('en-US-ChristopherNeural');
  assert.equal(engine.getState().isTrialMode, true, 'phải bật trial mode khi đổi giọng');
  assert.equal(fetchCalls.length, 1, 'phải prefetch 3 từ cho trial mode');

  fetchCalls.length = 0;
  engine.onCardChange(2); // Vượt qua trialBaseIndex >= 2
  assert.equal(engine.getState().isTrialMode, false, 'phải thoát trial mode');
  assert.equal(fetchCalls.length, 1, 'phải khôi phục sliding window 10 từ');
});

test('prewarm kích hoạt resume và tạo silent buffer khi có AudioContext', () => {
  let resumed = false;
  let bufferCreated = false;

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
    createBuffer(c, l, r) {
      bufferCreated = true;
      return { c, l, r };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => {},
      };
    }
  }

  const engine = new AudioEngine({ AudioContextClass: MockAudioContext });
  engine.prewarm();
  assert.equal(resumed, true);
  assert.equal(bufferCreated, true);
});

test('play với text rỗng không gọi fetch', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return { ok: true };
  };
  const engine = new AudioEngine();
  await engine.play('');
  await engine.play('   ');
  await engine.play('(n)'); // Chỉ chứa POS tag
  assert.equal(called, false);
});
