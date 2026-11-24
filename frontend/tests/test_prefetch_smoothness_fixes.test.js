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
const { KokoroClient, kokoroClient, DEFAULT_KOKORO_VOICE } = await import('../src/services/kokoroClient.js');
const { AudioEngine, audioEngine } = await import('../src/services/audioEngine.js');
const { AudioPlayerEngine } = await import('../src/services/audioPlayerEngine.js');

/* 1. canPrefetchLocally() & fallback when Kokoro cannot run locally */
test('Requirement 1: kokoroClient.canPrefetchLocally handles ready, metered iOS, initFailed, and worker availability', () => {
  const snap = snapshotGlobals();
  try {
    globalThis.localStorage = createStorageMock();
    const client = new KokoroClient();
    assert.equal(typeof client.canPrefetchLocally, 'function', 'canPrefetchLocally() must exist');

    // Ready always returns true even if metered
    client.status = 'ready';
    client.isDataSaverOrMetered = () => true;
    assert.equal(client.canPrefetchLocally(), true);

    // Idle on metered / iOS without confirmed download -> false
    client.status = 'idle';
    client.isDataSaverOrMetered = () => true;
    client.hasConfirmedModelDownload = () => false;
    assert.equal(client.canPrefetchLocally(), false);

    // Idle on metered with confirmed download -> true
    client.hasConfirmedModelDownload = () => true;
    assert.equal(client.canPrefetchLocally(), true);

    // _initFailed -> false when not ready
    client._initFailed = true;
    assert.equal(client.canPrefetchLocally(), false);
    client._initFailed = false;

    // isWorkerAvailable() === false -> false
    client.isWorkerAvailable = () => false;
    assert.equal(client.canPrefetchLocally(), false);
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 1: audioEngine falls through to Azure prefetch when useLocalKokoroTTS=true and canPrefetchLocally() is false', async () => {
  const snap = snapshotGlobals();
  const fetchCalls = [];
  const origCanPrefetch = kokoroClient.canPrefetchLocally;
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  const origStatus = kokoroClient.status;
  try {
    globalThis.localStorage = createStorageMock({
      quizfast_token_v1: 'tok_ios',
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'en-GB-SoniaNeural' }),
    });
    globalThis.fetch = async (url, opts = {}) => {
      fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
      return { ok: true, json: async () => ({}), blob: async () => new Blob(['mp3']) };
    };
    kokoroClient.status = 'idle';
    kokoroClient.canPrefetchLocally = () => false;
    let kokoroCalled = false;
    kokoroClient.prefetchWordsPriority = async () => { kokoroCalled = true; return 1; };

    const engine = new AudioEngine();
    await engine.prefetchCardsNow([{ term: 'resilience (n)' }]);

    assert.equal(kokoroCalled, false, 'Must skip Kokoro prefetch when canPrefetchLocally() is false');
    assert.ok(fetchCalls.some((c) => c.url === '/api/tts/prefetch'), 'Must fall through to Azure /api/tts/prefetch');
    assert.ok(fetchCalls.some((c) => c.url === '/api/tts'), 'Must prewarm Azure /api/tts blob');
  } finally {
    kokoroClient.canPrefetchLocally = origCanPrefetch;
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    kokoroClient.status = origStatus;
    restoreGlobals(snap);
  }
});

test('Requirement 1: audioEngine kicks off Kokoro AND lightweight Azure prewarm when status !== ready and canPrefetchLocally() === true', async () => {
  const snap = snapshotGlobals();
  const fetchCalls = [];
  const origCanPrefetch = kokoroClient.canPrefetchLocally;
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  const origStatus = kokoroClient.status;
  try {
    globalThis.localStorage = createStorageMock({
      quizfast_token_v1: 'tok_desktop',
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'en-GB-SoniaNeural' }),
    });
    globalThis.fetch = async (url, opts = {}) => {
      fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
      return { ok: true, json: async () => ({}), blob: async () => new Blob(['mp3']) };
    };
    kokoroClient.status = 'idle';
    kokoroClient.canPrefetchLocally = () => true;
    let kokoroCalled = false;
    kokoroClient.prefetchWordsPriority = async () => { kokoroCalled = true; return 2; };

    const engine = new AudioEngine();
    const res = await engine.prefetchCardsNow([
      { term: 'w1 (n)' },
      { term: 'w2 (n)' },
      { term: 'w3 (n)' },
      { term: 'w4 (n)' },
    ]);

    assert.equal(kokoroCalled, true, 'Must still kick off Kokoro prefetch');
    assert.equal(res, 2, 'Must preserve Kokoro enqueued count return value');
    await new Promise((r) => setTimeout(r, 10));
    const ttsCalls = fetchCalls.filter((c) => c.url === '/api/tts');
    assert.ok(ttsCalls.length >= 1 && ttsCalls.length <= 3, `Expected 1-3 lightweight Azure prewarm calls, got ${ttsCalls.length}`);
  } finally {
    kokoroClient.canPrefetchLocally = origCanPrefetch;
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    kokoroClient.status = origStatus;
    restoreGlobals(snap);
  }
});

test('Requirement 1: handlePrefetchDrained returns immediately without spinning into startCrossDeckCascade when !canPrefetchLocally()', async () => {
  const snap = snapshotGlobals();
  const origCanPrefetch = kokoroClient.canPrefetchLocally;
  const origStatus = kokoroClient.status;
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: true }),
    });
    kokoroClient.status = 'idle';
    kokoroClient.canPrefetchLocally = () => false;

    const engine = new AudioEngine();
    engine.cards = [{ term: 'a' }, { term: 'b' }, { term: 'c' }, { term: 'd' }];
    engine.lookaheadIndex = 3;
    let cascadeCalled = false;
    engine.startCrossDeckCascade = async () => { cascadeCalled = true; };

    await engine.handlePrefetchDrained();
    assert.equal(cascadeCalled, false, 'Must not start cross-deck cascade when !canPrefetchLocally()');
    assert.equal(engine.lookaheadIndex, 3, 'Must not advance lookaheadIndex when !canPrefetchLocally()');
  } finally {
    kokoroClient.canPrefetchLocally = origCanPrefetch;
    kokoroClient.status = origStatus;
    restoreGlobals(snap);
  }
});

/* 2. Harden Azure Prefetch */
test('Requirement 2: Guest (!token) skips POST /api/tts/prefetch and caps prewarmWindowBlobs to 1 item', async () => {
  const snap = snapshotGlobals();
  const fetchCalls = [];
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: false, speechVoice: 'en-GB-SoniaNeural' }),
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
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: false, speechVoice: 'en-GB-SoniaNeural' }),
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

    // 429 -> must NOT add to serverPrefetchedKeys
    statusToReturn = 429;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, '429 must not poison serverPrefetchedKeys');

    // 500 -> must NOT add
    statusToReturn = 500;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, '500 must not poison serverPrefetchedKeys');

    // Network error -> must NOT add
    shouldThrow = true;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, 'Network error must not poison serverPrefetchedKeys');
    shouldThrow = false;

    // 401 -> must NOT add AND triggers auth:expired
    statusToReturn = 401;
    await engine.prefetchAudioBatch(['retryword']);
    assert.equal(engine.serverPrefetchedKeys.has(key), false, '401 must not poison serverPrefetchedKeys');
    assert.ok(expiredEvents.includes('auth:expired'), '401 must dispatch auth:expired');

    // Re-set token, 200 ok -> MUST record key and skip duplicate future prefetch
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
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: false, speechVoice: 'en-GB-SoniaNeural' }),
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

/* 3. Cache-key & Voice normalization parity */
test('Requirement 3: extractWords & Pha 1 handlePrefetchDrained normalize (v)/sth/smart quotes identically to _playInternal', async () => {
  const snap = snapshotGlobals();
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  const origCanPrefetch = kokoroClient.canPrefetchLocally;
  const pha1Calls = [];
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: true, kokoroVoice: 'af_bella' }),
    });
    kokoroClient.canPrefetchLocally = () => true;
    kokoroClient.prefetchWordsPriority = async (hw, ex) => {
      pha1Calls.push({ hw, ex });
      return 1;
    };

    const engine = new AudioEngine();
    const card = { term: 'take sth (v)\nDon’t “take” sth for granted.' };
    const words = engine.extractWords(card);
    assert.deepEqual(words, ['take something', 'Don\'t "take" something for granted.']);

    // Verify Pha 1 handlePrefetchDrained produces exact same normalized strings
    engine.cards = [{ term: 'a' }, { term: 'b' }, { term: 'c' }, card];
    engine.lookaheadIndex = 3;
    await engine.handlePrefetchDrained();
    assert.equal(pha1Calls.length, 1);
    assert.deepEqual(pha1Calls[0].hw, ['take something']);
    assert.deepEqual(pha1Calls[0].ex, ['Don\'t "take" something for granted.']);
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    kokoroClient.canPrefetchLocally = origCanPrefetch;
    restoreGlobals(snap);
  }
});

test('Requirement 3: kokoroClient.prefetchWords and hasInFlightRequest normalize non-Kokoro voices via _resolveVoice', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client.pausePrefetch();
  assert.equal(typeof client._resolveVoice, 'function', '_resolveVoice must exist');
  assert.equal(client._resolveVoice('en-GB-SoniaNeural'), DEFAULT_KOKORO_VOICE);
  assert.equal(client._resolveVoice('local-nu-anh-nhe'), DEFAULT_KOKORO_VOICE);
  assert.equal(client._resolveVoice('bf_emma'), 'bf_emma');

  await client.prefetchWords(['parity'], 'en-GB-SoniaNeural', '0%');
  const expectedKey = client._buildCacheKey('parity', DEFAULT_KOKORO_VOICE, client._buildCacheKey ? undefined : undefined, undefined);
  // Build expected using rateToKokoroSpeed via synthesize key formula:
  assert.equal(client._prefetchQueue.length, 1);
  assert.equal(client._prefetchQueue[0].voice, DEFAULT_KOKORO_VOICE);

  client.inFlightPromises.set(client._prefetchQueue[0].cacheKey, Promise.resolve(new Blob(['x'])));
  assert.equal(client.hasInFlightRequest('parity', 'en-GB-SoniaNeural', '0%'), true);
  assert.equal(client.hasInFlightRequest('parity', 'local-nu-anh-nhe', '0%'), true);
});

/* 4. Replay stall, silent drop, double-tap self-abort */
test('Requirement 4: 0ms fast-path replay from azureKey when Kokoro !== ready without poisoning kokoroKey', async () => {
  const snap = snapshotGlobals();
  const origStatus = kokoroClient.status;
  const origSynthesize = kokoroClient.synthesize;
  let fetchCount = 0;
  let synthCount = 0;
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: true, kokoroVoice: 'af_bella', speechVoice: 'en-GB-SoniaNeural' }),
    });
    globalThis.fetch = async () => {
      fetchCount++;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    };
    kokoroClient.status = 'loading';
    kokoroClient.synthesize = async () => { synthCount++; return new Blob(['k']); };

    const engine = new AudioEngine();
    const azureKey = engine.getCacheKey('fastreplay', 'en-GB-SoniaNeural', '0%');
    const kokoroKey = engine.getKokoroBufferKey('fastreplay', 'af_bella', 0.92, 'articulate');
    engine.blobCache.set(azureKey, 'blob:azure-cached');
    const played = [];
    engine.fallbackHTML5Play = async (url) => { played.push(url); };

    const t0 = Date.now();
    await engine.play('fastreplay');
    const elapsed = Date.now() - t0;

    assert.equal(synthCount, 0, 'Must not wait on Kokoro synthesize when status !== ready and azureKey is cached');
    assert.equal(fetchCount, 0, 'Must not re-fetch /api/tts');
    assert.deepEqual(played, ['blob:azure-cached']);
    assert.equal(engine.blobCache.has(kokoroKey), false, 'F1 invariant: kokoroKey must stay clean');
    assert.ok(elapsed < 100, `Expected 0ms replay, took ${elapsed}ms`);
  } finally {
    kokoroClient.status = origStatus;
    kokoroClient.synthesize = origSynthesize;
    restoreGlobals(snap);
  }
});

test('Requirement 4: silent playback edge case passes blobCache URL to _playFromBuffer and re-fetches if ctx not running & audioUrl missing', async () => {
  const snap = snapshotGlobals();
  const origStatus = kokoroClient.status;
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
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: true, kokoroVoice: 'af_bella', speechVoice: 'en-GB-SoniaNeural' }),
    });
    globalThis.URL = { createObjectURL: () => 'blob:refetched', revokeObjectURL: () => {} };
    globalThis.fetch = async () => {
      fetched++;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    };
    kokoroClient.status = 'loading';

    // Case A: audioBufferCache hit + blobCache hit on azureKey when useKokoro=true -> _playFromBuffer receives blobCache URL and falls back
    const engine = new AudioEngine({ AudioContextClass: DynamicCtx });
    engine.getOrCreateAudioContext();
    const azureKey = engine.getCacheKey('edgecaseA', 'en-GB-SoniaNeural', '0%');
    engine.audioBufferCache.set(azureKey, { duration: 1 });
    engine.blobCache.set(azureKey, 'blob:azure-fallback');
    engine.fallbackHTML5Play = async (url) => { playedUrls.push(url); };

    await engine.play('edgecaseA');
    assert.deepEqual(playedUrls, ['blob:azure-fallback'], 'Fallback HTML5 play must receive azureKey blobCache URL');
    assert.equal(fetched, 0);

    // Case B: ctx was running during fetchPromise (blobCache evicted), then becomes suspended before playback -> must re-fetch instead of dropping silently
    const engine2 = new AudioEngine({ AudioContextClass: DynamicCtx });
    engine2.getOrCreateAudioContext();
    const azureKey2 = engine2.getCacheKey('edgecaseB', 'en-GB-SoniaNeural', '0%');
    engine2.audioBufferCache.set(azureKey2, { duration: 1 });
    engine2.fallbackHTML5Play = async (url) => { playedUrls.push(url); };
    globalThis.localStorage.setItem('quizlet_jenny_settings_v1', JSON.stringify({ useLocalKokoroTTS: false, speechVoice: 'en-GB-SoniaNeural' }));
    // Bypass fast-path by keeping audioBufferCache populated right after fast-path check OR forcing ctx state change
    // Actually test when audioBufferCache was populated before resume() or ctx flips from running -> suspended during async fetchPromise!
    engine2.audioBufferCache.clear();
    let stateVal = 'running';
    let decodeCalled = 0;
    engine2.audioCtx = {
      get state() { return stateVal; },
      async resume() {},
      async decodeAudioData() { decodeCalled++; return { ok: true }; },
    };
    // Simulate cache entry placed just after fast-path while ctx turns suspended before playback
    const origGetLocal = engine2._fetchAzureAudioUrl.bind(engine2);
    let fetchCallsB = 0;
    engine2._fetchAzureAudioUrl = async (...args) => {
      fetchCallsB++;
      if (fetchCallsB === 1) {
        // Pretend first call resolved with null URL while audioBufferCache got populated and ctx turned suspended
        engine2.audioBufferCache.set(azureKey2, { duration: 1 });
        stateVal = 'suspended';
        return null;
      }
      return origGetLocal(...args);
    };
    await engine2.play('edgecaseB');
    assert.equal(fetched, 1, 'Must re-fetch instead of silently dropping when ctx not running and blobCache evicted');
    assert.equal(playedUrls.at(-1), 'blob:refetched');

    // Also verify non-OK /api/tts response attaches err.status and 401 dispatches auth:expired
    const expiredEvents = [];
    globalThis.CustomEvent = class CustomEvent { constructor(t) { this.type = t; } };
    globalThis.window = { dispatchEvent: (e) => expiredEvents.push(e.type), addEventListener: () => {}, removeEventListener: () => {} };
    globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ detail: 'Unauthorized' }) });
    await assert.rejects(engine2.play('unauth-word'), (err) => err.status === 401);
    assert.ok(expiredEvents.includes('auth:expired'), '401 on /api/tts must dispatch auth:expired');
  } finally {
    kokoroClient.status = origStatus;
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
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: false, speechVoice: 'en-GB-SoniaNeural' }),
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
    await new Promise((r) => setTimeout(r, 5)); // Let p1 enter fetch()
    const p2 = engine.play('doubletap');
    await Promise.all([p1, p2]);

    assert.equal(abortedCount, 0, 'Double-tap on same word must NOT abort in-flight fetch');
    assert.equal(fetchCount, 1, 'Double-tap must reuse single /api/tts request');
    assert.equal(played.length, 1, 'Only the latest tap should play');
  } finally {
    restoreGlobals(snap);
  }
});

/* 5. LRU clear, deferred revoke, cascade RAM skip, frozen cap, visibility, serialization, resumePrefetch, UI contracts */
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
    engine.blobCache.set('k3', 'blob:three'); // evicts k1

    assert.deepEqual(revoked, [], 'Must NOT revoke active audio element src mid-playback');
    engine.stop();
    assert.deepEqual(revoked, ['blob:active'], 'Must revoke deferred URL once playback stops');
  } finally {
    restoreGlobals(snap);
  }
});

test('Requirement 5: _unsubKokoroWord skips RAM ingestAudioBlob during background cascade for non-window words', async () => {
  const engine = new AudioEngine();
  engine.cards = [{ term: 'activeWord' }];
  engine.currentIndex = 0;
  engine._cascadePhase = 'phase2';

  const ingested = [];
  engine.ingestAudioBlob = async (word) => { ingested.push(word); return 'blob:ok'; };

  kokoroClient._emitWordSynthesized({
    word: 'otherDeckWord',
    voice: 'af_bella',
    blob: new Blob(['x']),
    cacheKey: 'kokoro:af_bella:1:articulate:otherdeckword',
  });
  await Promise.resolve();
  assert.deepEqual(ingested, [], 'Must skip RAM ingest for non-window word during background cascade');

  kokoroClient._emitWordSynthesized({
    word: 'activeWord',
    voice: 'af_bella',
    blob: new Blob(['y']),
    cacheKey: 'kokoro:af_bella:1:articulate:activeword',
  });
  await Promise.resolve();
  assert.deepEqual(ingested, ['activeWord'], 'Active window word should still ingest');
  engine._unsubKokoroWord?.();
  engine._unsubKokoroDrain?.();
  engine._unsubKokoroStatus?.();
});

test('Requirement 5: _frozenPrefetchItems capped to 30 and cleared on onVoiceChanged; suspended visibility preserves audioBufferCache', () => {
  const snap = snapshotGlobals();
  const origQueue = kokoroClient._prefetchQueue;
  try {
    globalThis.localStorage = createStorageMock();
    kokoroClient.pausePrefetch();
    const engine = new AudioEngine();
    kokoroClient._prefetchQueue = Array.from({ length: 45 }, (_, i) => ({ word: `w${i}`, isHeadword: true }));
    engine.setCards([{ term: 'newdeck' }]);
    assert.equal(engine._frozenPrefetchItems.length, 30, '_frozenPrefetchItems must be capped at 30');

    engine.onVoiceChanged('en-US-JennyNeural');
    assert.equal(engine._frozenPrefetchItems.length, 0, 'onVoiceChanged must clear _frozenPrefetchItems');

    // Suspended tab switch preserves audioBufferCache
    engine.audioCtx = { state: 'suspended', resume: () => Promise.resolve() };
    engine.audioBufferCache.set('keep_me', { pcm: 1 });
    engine.handleAppBecameVisible(false);
    assert.equal(engine.audioBufferCache.has('keep_me'), true, 'Ordinary suspended tab switch must NOT clear audioBufferCache');

    // Interrupted clears audioBufferCache
    engine.audioCtx = { state: 'interrupted', resume: () => Promise.resolve() };
    engine.handleAppBecameVisible(false);
    assert.equal(engine.audioBufferCache.has('keep_me'), false, 'Interrupted state must clear audioBufferCache');
  } finally {
    kokoroClient._prefetchQueue = origQueue;
    kokoroClient.clearPrefetchQueue();
    kokoroClient.resumePrefetch();
    restoreGlobals(snap);
  }
});

test('Requirement 5: kokoroClient.prefetchWords serializes async checks, cancels stale gen on clearPrefetchQueue, and resumePrefetch emits drain when empty', async () => {
  const snap = snapshotGlobals();
  const { indexedDB } = createIdbMock();
  try {
    globalThis.indexedDB = indexedDB;
    const client = new KokoroClient();
    client.status = 'ready';
    client.pausePrefetch();

    const p1 = client.prefetchWords(['stale1', 'stale2'], 'af_bella', '0%');
    client.clearPrefetchQueue();
    const p2 = client.prefetchWords(['fresh1'], 'af_bella', '0%');

    const [c1, c2] = await Promise.all([p1, p2]);
    assert.equal(c1, 0, 'Stale prefetchWords before clearPrefetchQueue must cancel cleanly');
    assert.equal(c2, 1);
    assert.deepEqual(client._prefetchQueue.map((i) => i.word), ['fresh1']);

    client.clearPrefetchQueue();
    let drained = false;
    client.addDrainListener(() => { drained = true; });
    client.resumePrefetch();
    assert.equal(drained, true, 'resumePrefetch must emit drain when queue is empty and not prefetching');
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
  assert.match(learnSrc, /audioEngine\.setCards\(\s*reviewQueue\s*&&\s*reviewQueue\.length\s*>\s*0\s*\?\s*reviewQueue\s*:\s*initializedCards/);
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

test('Requirement 5: audioEngine.handlePrefetchDrained reads from _upcomingCards before falling back to this.cards', async () => {
  const snap = snapshotGlobals();
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  const origCanPrefetch = kokoroClient.canPrefetchLocally;
  const drainedWords = [];
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: true, kokoroVoice: 'af_bella' }),
    });
    kokoroClient.canPrefetchLocally = () => true;
    kokoroClient.prefetchWordsPriority = async (hw) => {
      drainedWords.push(...hw);
      return hw.length;
    };

    const engine = new AudioEngine();
    engine.cards = [{ term: 'orig1' }, { term: 'orig2' }, { term: 'orig3' }, { term: 'orig4' }];
    // Simulate LearnMode shuffled reviewQueue of 4 remaining cards passed via onCardChange
    engine.onCardChange(2, [{ term: 'shuf1' }, { term: 'shuf2' }, { term: 'shuf3' }, { term: 'shuf4' }]);
    drainedWords.length = 0;

    await engine.handlePrefetchDrained();
    assert.deepEqual(drainedWords, ['shuf4'], 'handlePrefetchDrained must read from _upcomingCards (shuffled queue) rather than stale this.cards');
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    kokoroClient.canPrefetchLocally = origCanPrefetch;
    restoreGlobals(snap);
  }
});
