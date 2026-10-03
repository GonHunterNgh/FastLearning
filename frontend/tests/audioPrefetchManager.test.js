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

test('getState có 2 field mới prefetchNowCalls / lastPrefetchNowWords', () => {
  const mgr = new AudioPrefetchManager();
  const st = mgr.getState();
  assert.equal(st.prefetchNowCalls, 0);
  assert.equal(st.lastPrefetchNowWords, 0);
  for (const key of [
    'activeVoice',
    'currentIndex',
    'isTrialMode',
    'trialBaseIndex',
    'cardCount',
    'prefetchNowCalls',
    'lastPrefetchNowWords',
  ]) {
    assert.ok(key in st, `getState() thiếu field ${key}`);
  }
});

test('prefetchCardsNow với mảng rỗng / toàn null không tăng bộ đếm', () => {
  const mgr = new AudioPrefetchManager();
  mgr.prefetchCardsNow([]);
  mgr.prefetchCardsNow(null);
  mgr.prefetchCardsNow([null, undefined]);
  const st = mgr.getState();
  assert.equal(st.prefetchNowCalls, 0);
  assert.equal(st.lastPrefetchNowWords, 0);
});

test('prefetchCardsNow tăng bộ đếm đúng 1 và gửi đúng words các thẻ chỉ định', async () => {
  fetchCalls.length = 0;
  const mgr = new AudioPrefetchManager();
  const cards = [
    { id: 'c1', term: 'zebra-crossing (n)\nWait at the zebra crossing.' },
    { id: 'c2', term: 'quokka (n)', example: 'A quokka looks always smiling.' },
    null,
  ];
  mgr.prefetchCardsNow(cards);
  const st = mgr.getState();
  assert.equal(st.prefetchNowCalls, 1);
  assert.equal(st.lastPrefetchNowWords, 4);

  const req = fetchCalls.find((c) => c.url === '/api/tts/prefetch');
  assert.ok(req, 'phải có 1 call POST /api/tts/prefetch');
  assert.deepEqual(req.body.words, [
    'zebra-crossing',
    'Wait at the zebra crossing.',
    'quokka',
    'A quokka looks always smiling.',
  ]);
  assert.equal(req.body.voice, st.activeVoice);
});

test('gọi 2 lần liên tiếp -> bộ đếm tăng dần, không đụng đ.cards hay currentIndex', () => {
  const mgr = new AudioPrefetchManager();
  mgr.setCards([{ term: 'alpha (n)' }, { term: 'beta (n)' }]);
  assert.equal(mgr.getState().currentIndex, 0);
  mgr.prefetchCardsNow([{ term: 'gamma (n)' }]);
  mgr.prefetchCardsNow([{ term: 'delta (n)' }]);
  const st = mgr.getState();
  assert.equal(st.prefetchNowCalls, 2);
  assert.equal(st.lastPrefetchNowWords, 1);
  assert.equal(st.cardCount, 2);
  assert.equal(st.currentIndex, 0);
});
