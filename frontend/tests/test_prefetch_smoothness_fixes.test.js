import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function createStorageMock(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    _store: store,
  };
}

function createIdbMock() {
  const records = new Map();
  const storeObj = {
    count(key) {
      const req = {};
      queueMicrotask(() => {
        req.result = key === undefined ? records.size : (records.has(key) ? 1 : 0);
        req.onsuccess?.();
      });
      return req;
    },
    get(key) {
      const req = {};
      queueMicrotask(() => {
        req.result = records.get(key);
        req.onsuccess?.();
      });
      return req;
    },
    put(record) {
      records.set(record.key, record);
      return {};
    },
    index() {
      return {
        openCursor() {
          const req = {};
          queueMicrotask(() => { req.result = null; req.onsuccess?.({ target: req }); });
          return req;
        },
      };
    },
  };
  const indexedDB = {
    open() {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx = {
              objectStore: () => storeObj,
              oncomplete: null,
              onerror: null,
            };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
        };
        req.onsuccess?.();
      });
      return req;
    },
  };
  return { indexedDB, records };
}

function snapshotGlobals() {
  return {
    localStorage: globalThis.localStorage,
    fetch: globalThis.fetch,
    URL: globalThis.URL,
    Audio: globalThis.Audio,
    window: globalThis.window,
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    indexedDB: globalThis.indexedDB,
    CustomEvent: globalThis.CustomEvent,
  };
}

function restoreGlobals(snap) {
  for (const key of ['localStorage', 'fetch', 'URL', 'Audio', 'window', 'indexedDB', 'CustomEvent']) {
    if (snap[key] === undefined) delete globalThis[key];
    else globalThis[key] = snap[key];
  }
  if (snap.navigator) {
    Object.defineProperty(globalThis, 'navigator', snap.navigator);
  }
}

const { createLruCache } = await import('../src/services/lruCache.js');
const { AudioEngine, audioEngine } = await import('../src/services/audioEngine.js');
const { AudioPlayerEngine } = await import('../src/services/audioPlayerEngine.js');
const { authHeaders, handleUnauthorized } = await import('../src/services/api.js');

/* 1. Harden Server Prefetch */
test('Requirement 2: Guest (!token) skips POST /api/tts/prefetch and caps prewarmWindowBlobs to 1 item', async () => {
  const snap = snapshotGlobals();
  const fetchCalls = [];
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ voiceId: 'us-female', voiceEmotion: 'articulate' }),
    });
    globalThis.fetch = async (url, opts = {}) => {
      fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
      return { ok: true, blob: async () => new Blob(['mp3']) };
    };

    const engine = new AudioEngine();
    await engine.prefetchCardsNow([
      { term: 'first (n)\nFirst example.' },
      { term: 'second (n)\nSecond example.' },
      { term: 'third (n)' },
    ]);

    const prefetchCalls = fetchCalls.filter((c) => c.url === '/api/tts/prefetch');
    const ttsCalls = fetchCalls.filter((c) => c.url === '/api/tts');
    assert.equal(prefetchCalls.length, 0, 'Unauthenticated guest must NOT call /api/tts/prefetch');
    assert.equal(ttsCalls.length, 1, 'Guest prewarmWindowBlobs must be capped to 1 item');
    assert.equal(ttsCalls[0].body.text, 'first');
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 2: serverPrefetchedKeys NOT poisoned on 429/500/network error; 401 dispatches auth:expired; res.ok records key', async () => {
  const snap = snapshotGlobals();
  let statusToReturn = 429;
  let shouldThrow = false;
  let prefetchCount = 0;
  const expiredEvents = [];
  try {
    globalThis.localStorage = createStorageMock({
      quizfast_token_v1: 'tok_user',
      quizlet_jenny_settings_v1: JSON.stringify({ voiceId: 'us-female', voiceEmotion: 'articulate' }),
    });
    globalThis.CustomEvent = class CustomEvent {
      constructor(type) { this.type = type; }
    };
    globalThis.window = {
      dispatchEvent: (evt) => expiredEvents.push(evt.type),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    globalThis.fetch = async (url) => {
      if (url === '/api/tts/prefetch') {
        prefetchCount++;
        if (shouldThrow) throw new Error('network error');
        return { ok: statusToReturn >= 200 && statusToReturn < 300, status: statusToReturn, json: async () => ({}) };
      }
      return { ok: true, blob: async () => new Blob(['mp3']) };
    };

    const engine = new AudioEngine();
    const key = engine.getCacheKey('retryword', engine.activeVoice, engine.activeRate);

    statusToReturn = 429;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, '429 must not poison serverPrefetchedKeys');

    statusToReturn = 500;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, '500 must not poison serverPrefetchedKeys');

    shouldThrow = true;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, 'Network error must not poison serverPrefetchedKeys');
    shouldThrow = false;

    statusToReturn = 401;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, '401 must not poison serverPrefetchedKeys');
    assert.ok(expiredEvents.includes('auth:expired'), '401 must dispatch auth:expired');

    globalThis.localStorage.setItem('quizfast_token_v1', 'tok_user2');
    statusToReturn = 200;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), true, '200 ok must record serverPrefetchedKeys');
    const before = prefetchCount;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(prefetchCount, before, 'Subsequent call should skip server prefetch once res.ok succeeded');
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 2: authenticated prewarmWindowBlobs warms up to 4 items with bounded concurrency=2, decodes AudioBuffer, and saves to IndexedDB', async () => {
  const snap = snapshotGlobals();
  const { indexedDB, records } = createIdbMock();
  let activeFetches = 0;
  let maxConcurrentFetches = 0;
  let ttsCalls = 0;
  const createdUrls = [];
  class MockCtx {
    constructor() { this.state = 'running'; this.sampleRate = 44100; this.destination = {}; }
    createBuffer() { return {}; }
    createBufferSource() { return { buffer: null, connect: () => {}, start: () => {} }; }
    async decodeAudioData(ab) { return { decoded: true, bytes: ab.byteLength }; }
  }
  try {
    globalThis.indexedDB = indexedDB;
    globalThis.localStorage = createStorageMock({
      quizfast_token_v1: 'tok_auth',
      quizfast_audio_cache_version_v2: '2',
      quizlet_jenny_settings_v1: JSON.stringify({ voiceId: 'us-female', voiceEmotion: 'articulate' }),
    });
    globalThis.URL = {
      createObjectURL: () => {
        const u = `blob:test/${createdUrls.length + 1}`;
        createdUrls.push(u);
        return u;
      },
      revokeObjectURL: () => {},
    };
    globalThis.fetch = async (url) => {
      if (url === '/api/tts/prefetch') return { ok: true, status: 200, json: async () => ({}) };
      ttsCalls++;
      activeFetches++;
      maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetches);
      await new Promise((r) => setTimeout(r, 15));
      activeFetches--;
      return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array(12)], { type: 'audio/mpeg' }) };
    };

    const engine = new AudioEngine({ AudioContextClass: MockCtx });
    engine.getOrCreateAudioContext();
    await engine.prefetchAudioBatch(['w1', 'w2', 'w3', 'w4', 'w5']);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(ttsCalls, 4, 'Authenticated prewarmWindowBlobs must warm up to 4 items');
    assert.ok(maxConcurrentFetches <= 2, `Expected max concurrency <= 2, got ${maxConcurrentFetches}`);
    const key1 = engine.getCacheKey('w1', engine.activeVoice, engine.activeRate);
    const key4 = engine.getCacheKey('w4', engine.activeVoice, engine.activeRate);
    assert.ok(engine.blobCache.has(key1) && engine.blobCache.has(key4), 'Blobs must be stored in blobCache');
    assert.ok(engine.audioBufferCache.has(key1) && engine.audioBufferCache.has(key4), 'AudioBuffers must be decoded into audioBufferCache');
    assert.ok(records.has(key1), 'Prewarmed audio must be saved to IndexedDB');
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 4: silent playback edge case passes blobCache URL to _playFromBuffer and re-fetches if ctx not running & audioUrl missing', async () => {
  const snap = snapshotGlobals();
  let fetched = 0;
  const playedUrls = [];
  let ctxState = 'running';
  class DynamicCtx {
    get state() { return ctxState; }
    async resume() {}
    async decodeAudioData() { return { ok: true }; }
    createBuffer() { return {}; }
    createBufferSource() { throw new Error('WebKit BufferSource rejected'); }
  }
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ voiceId: 'us-female', voiceEmotion: 'articulate' }),
    });
    globalThis.URL = { createObjectURL: () => 'blob:refetched', revokeObjectURL: () => {} };
    globalThis.fetch = async () => {
      fetched++;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    };

    // Case A: audioBufferCache hit + blobCache hit -> _playFromBuffer receives blobCache URL and falls back
    const engine = new AudioEngine({ AudioContextClass: DynamicCtx });
    engine.getOrCreateAudioContext();
    const keyA = engine.getCacheKey('edgecaseA');
    engine.audioBufferCache.set(keyA, { duration: 1 });
    engine.blobCache.set(keyA, 'blob:studio-fallback');
    engine.fallbackHTML5Play = async (url) => { playedUrls.push(url); };

    await engine.play('edgecaseA');
    assert.deepEqual(playedUrls, ['blob:studio-fallback'], 'Fallback HTML5 play must receive blobCache URL');
    assert.equal(fetched, 0);

    // Case B: ctx flips from running -> suspended during async fetch -> must re-fetch instead of dropping silently
    const engine2 = new AudioEngine({ AudioContextClass: DynamicCtx });
    engine2.getOrCreateAudioContext();
    const keyB = engine2.getCacheKey('edgecaseB');
    engine2.fallbackHTML5Play = async (url) => { playedUrls.push(url); };
    let stateVal = 'running';
    engine2.audioCtx = {
      get state() { return stateVal; },
      async resume() {},
      async decodeAudioData() { return { ok: true }; },
    };
    const origFetchFn = engine2._fetchServerAudioUrl.bind(engine2);
    let fetchCallsB = 0;
    engine2._fetchServerAudioUrl = async (...args) => {
      fetchCallsB++;
      if (fetchCallsB === 1) {
        engine2.audioBufferCache.set(keyB, { duration: 1 });
        stateVal = 'suspended';
        return null;
      }
      return origFetchFn(...args);
    };
    await engine2.play('edgecaseB');
    assert.equal(fetched, 1, 'Must re-fetch instead of silently dropping when ctx not running and blobCache evicted');
    assert.equal(playedUrls.at(-1), 'blob:refetched');

    // Non-OK /api/tts response attaches err.status and authenticated 401 dispatches auth:expired
    const expiredEvents = [];
    globalThis.localStorage.setItem('quizfast_token_v1', 'tok_play_401');
    globalThis.CustomEvent = class CustomEvent { constructor(t) { this.type = t; } };
    globalThis.window = { dispatchEvent: (e) => expiredEvents.push(e.type), addEventListener: () => {}, removeEventListener: () => {} };
    globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ detail: 'Unauthorized' }) });
    await assert.rejects(engine2.play('unauth-word'), (err) => err.status === 401);
    assert.ok(expiredEvents.includes('auth:expired'), '401 on /api/tts must dispatch auth:expired');
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 4: rapid double-tap on same word does NOT abort activeAbortController and shares single /api/tts fetch', async () => {
  const snap = snapshotGlobals();
  let fetchCount = 0;
  let abortedCount = 0;
  const played = [];
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ voiceId: 'us-female', voiceEmotion: 'articulate' }),
    });
    globalThis.URL = { createObjectURL: () => 'blob:doubletap', revokeObjectURL: () => {} };
    globalThis.fetch = (_url, opts = {}) => {
      fetchCount++;
      if (opts.signal?.aborted) {
        abortedCount++;
        const err = new Error('Aborted');
        err.name = 'AbortError';
        return Promise.reject(err);
      }
      return new Promise((resolve, reject) => {
        opts.signal?.addEventListener('abort', () => {
          abortedCount++;
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
        setTimeout(() => {
          resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
        }, 30);
      });
    };

    const engine = new AudioEngine();
    engine.fallbackHTML5Play = async (url) => { played.push(url); };

    const p1 = engine.play('doubletap');
    await new Promise((r) => setTimeout(r, 5));
    const p2 = engine.play('doubletap');
    await Promise.all([p1, p2]);

    assert.equal(abortedCount, 0, 'Double-tap on same word must NOT abort in-flight fetch');
    assert.equal(fetchCount, 1, 'Double-tap must reuse single /api/tts request');
    assert.equal(played.length, 1, 'Only the latest tap should play');
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 5: lruCache.clear() invokes onEvict for all entries before clearing', () => {
  const evicted = [];
  const cache = createLruCache(5, (val, key) => evicted.push([key, val]));
  cache.set('k1', 'v1');
  cache.set('k2', 'v2');
  cache.clear();
  assert.equal(cache.size, 0);
  assert.deepEqual(evicted, [['k1', 'v1'], ['k2', 'v2']]);
});

test('Requirement 5: blobCache onEvict defers URL.revokeObjectURL while currentAudioElement.src matches', async () => {
  const snap = snapshotGlobals();
  const revoked = [];
  try {
    globalThis.URL = {
      createObjectURL: () => 'blob:x',
      revokeObjectURL: (u) => revoked.push(u),
    };
    const engine = new AudioEngine({ maxCacheSize: 2 });
    engine.blobCache.set('k1', 'blob:active');
    engine.currentAudioElement = { src: 'blob:active', pause() {}, currentTime: 0 };
    engine.blobCache.set('k2', 'blob:two');
    engine.blobCache.set('k3', 'blob:three');

    assert.deepEqual(revoked, [], 'Must NOT revoke active audio element src mid-playback');
    engine.stop();
    assert.deepEqual(revoked, ['blob:active'], 'Must revoke deferred URL once playback stops');
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 5: audioPlayerEngine uses onCardChange and UI components match alignment fixes', async () => {
  const origOnCardChange = audioEngine.onCardChange;
  const origPrefetch = audioEngine.prefetchCardsNow;
  const origPlay = audioEngine.play;
  const calls = [];
  try {
    audioEngine.onCardChange = (idx, upcoming) => { calls.push({ idx, upcoming }); };
    audioEngine.prefetchCardsNow = async () => { throw new Error('Should not call prefetchCardsNow directly from audioPlayerEngine'); };
    audioEngine.play = async () => {};

    const player = new AudioPlayerEngine();
    player.cards = [{ term: 'c1' }, { term: 'c2' }, { term: 'c3' }];
    player.isPlaying = true;
    const p = player.runCardSequence(0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].idx, 0);
    assert.deepEqual(calls[0].upcoming, [{ term: 'c2' }, { term: 'c3' }]);
    player.stop();
    await p.catch(() => {});
  } finally {
    audioEngine.onCardChange = origOnCardChange;
    audioEngine.prefetchCardsNow = origPrefetch;
    audioEngine.play = origPlay;
  }

  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const learnSrc = read('src/components/LearnMode.jsx');
  assert.match(learnSrc, /const prefetchTarget = canScopeBeEmpty[\s\S]*?audioEngine\.setCards\(prefetchTarget\)/);
  const spellingSrc = read('src/components/SpellingMode.jsx');
  assert.match(spellingSrc, /queue\.length\s*>\s*0\s*\?\s*queue\s*:\s*effectiveCards/);
  const matchSrc = read('src/components/MatchMode.jsx');
  assert.match(matchSrc, /prefetchCardsNow\([^)]*headwordsOnly:\s*true/);
  const quizSrc = read('src/components/QuizMode.jsx');
  assert.match(quizSrc, /prefetchCardsNow\([\s\S]*?headwordsOnly:\s*true/);
  assert.doesNotMatch(quizSrc, /if\s*\(\s*!text\s*\|\|\s*isPlayingAudio\s*\)/, 'QuizMode must allow interrupting/re-clicking audio');
  const onboardingSrc = read('src/components/VoiceOnboardingModal.jsx');
  assert.doesNotMatch(onboardingSrc, /primeOnUserGesture/, 'VoiceOnboardingModal must not call non-existent primeOnUserGesture');
  assert.match(onboardingSrc, /audioEngine\?\.prewarm\?\.\(\)|audioEngine\.prewarm/);
  const settingsSrc = read('src/components/SettingsModal.jsx');
  assert.doesNotMatch(settingsSrc, /audioEngine\.onVoiceChange\([^)]*\);\s*\n\s*\}\s*\n\s*if\s*\(onSaveSettings\)/, 'SettingsModal must not call duplicate onVoiceChange before onSaveSettings');
});

test('#4: 401 ignores guest, retries once on rotated token, deduplicates concurrent 401s, and guards api.js', async () => {
  const snap = snapshotGlobals();
  const expiredEvents = [];
  let fetchCalls = 0;
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ voiceId: 'us-female', voiceEmotion: 'articulate' }),
    });
    globalThis.CustomEvent = class CustomEvent { constructor(t) { this.type = t; } };
    globalThis.URL = { createObjectURL: () => 'blob:rotated-ok', revokeObjectURL: () => {} };
    globalThis.window = {
      __qfHasAuthExpiredHandler: true,
      dispatchEvent: (e) => expiredEvents.push(e.type),
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    // 1. Guest without token -> 401 must NOT dispatch auth:expired
    globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ detail: 'Unauthorized' }) });
    const guestEngine = new AudioEngine();
    await assert.rejects(guestEngine.play('guest-401'), (err) => err.status === 401);
    assert.equal(expiredEvents.length, 0, 'Guest 401 must not trigger auth:expired');

    // 2. Rotated token mid-flight -> retries once with new token and succeeds without logout
    globalThis.localStorage.setItem('quizfast_token_v1', 'tok_old');
    const authHeadersSeen = [];
    globalThis.fetch = async (_url, opts) => {
      fetchCalls++;
      authHeadersSeen.push(opts.headers.Authorization);
      if (fetchCalls === 1) {
        globalThis.localStorage.setItem('quizfast_token_v1', 'tok_new');
        return { ok: false, status: 401, json: async () => ({ detail: 'Old token' }) };
      }
      return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) };
    };
    const rotEngine = new AudioEngine();
    const played = [];
    rotEngine.fallbackHTML5Play = async (url) => { played.push(url); };
    await rotEngine.play('rotated-word');
    assert.deepEqual(authHeadersSeen, ['Bearer tok_old', 'Bearer tok_new']);
    assert.deepEqual(played, ['blob:rotated-ok']);
    assert.equal(expiredEvents.length, 0, 'Rotated token must not expire session');

    // 3. Concurrent prewarm 401s with same current token dispatch auth:expired exactly once
    globalThis.localStorage.setItem('quizfast_token_v1', 'tok_same_expired');
    globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ detail: 'Expired' }) });
    const concEngine = new AudioEngine();
    await concEngine.prewarmWindowBlobs(
      [
        { text: 'c1', key: concEngine.getCacheKey('c1') },
        { text: 'c2', key: concEngine.getCacheKey('c2') },
        { text: 'c3', key: concEngine.getCacheKey('c3') },
      ],
      'us-female',
      '0%'
    );
    assert.equal(expiredEvents.length, 1, 'Concurrent 401s for same token must dispatch auth:expired once');
    assert.equal(globalThis.localStorage.getItem('quizfast_token_v1'), 'tok_same_expired', 'App.jsx owns clearAuthSession when mounted');

    // 4. api.js handleUnauthorized ignores stale rotated token
    const h = authHeaders();
    assert.equal(h._sentToken, 'tok_same_expired');
    globalThis.localStorage.setItem('quizfast_token_v1', 'tok_fresh_api');
    handleUnauthorized({ status: 401 }, h._sentToken);
    assert.equal(expiredEvents.length, 1, 'api.js handleUnauthorized must ignore stale rotated token');
  } finally {
    restoreGlobals(snap);
  }
});
