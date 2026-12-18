import { test } from 'node:test';
import assert from 'node:assert/strict';

function mockLocalStorage(overrides = {}) {
  const store = new Map();
  store.set('quizlet_jenny_settings_v1', JSON.stringify({
    useLocalKokoroTTS: true, kokoroVoice: 'af_bella',
    kokoroEmotion: 'articulate', speechRate: '0%', ...overrides,
  }));
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

test('P1 (Behavioral): kokoroClient.preloadIfCached checks cache and triggers loadModel only when cached', async () => {
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  const origCaches = globalThis.caches;
  const origLoad = kokoroClient.loadModel;
  const origStatus = kokoroClient.status;

  try {
    kokoroClient.status = 'idle';

    // 1. Nhánh Cache Miss: không có model trong CacheStorage -> KHÔNG gọi loadModel
    let loadedOnMiss = false;
    kokoroClient.loadModel = async () => { loadedOnMiss = true; return true; };
    globalThis.caches = {
      open: async () => ({
        match: async () => null,
      }),
    };
    await kokoroClient.preloadIfCached();
    assert.equal(loadedOnMiss, false, 'Should not call loadModel when cache is empty/miss');

    // 2. Nhánh Cache Hit: đã có model trong CacheStorage -> PHẢI gọi loadModel
    let loadedOnHit = false;
    kokoroClient.loadModel = async () => { loadedOnHit = true; return true; };
    globalThis.caches = {
      open: async () => ({
        match: async () => new Response('model-data'),
      }),
    };
    await kokoroClient.preloadIfCached();
    assert.equal(loadedOnHit, true, 'Must call loadModel when model exists in CacheStorage');
  } finally {
    globalThis.caches = origCaches;
    kokoroClient.loadModel = origLoad;
    kokoroClient.status = origStatus;
  }
});

test('P2 (Behavioral): kokoroClient handles idle_unloaded and worker.onerror', async () => {
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  const origStatus = kokoroClient.status;
  const origWorker = kokoroClient.worker;
  const origInitFailed = kokoroClient._initFailed;
  const origError = kokoroClient.error;
  const origWindow = globalThis.window;
  const origWorkerGlobal = globalThis.Worker;
  const origLocalStorage = globalThis.localStorage;

  try {
    // 1. Kiểm tra _handleWorkerMessage với sự kiện 'idle_unloaded'
    kokoroClient.status = 'ready';
    let notifiedState = null;
    const unsub = kokoroClient.subscribe((state) => {
      notifiedState = state;
    });

    kokoroClient._handleWorkerMessage({ type: 'idle_unloaded' });
    assert.equal(kokoroClient.status, 'idle', 'Status must be reset from ready to idle via _handleWorkerMessage');
    assert.equal(notifiedState?.status, 'idle', 'Subscribers must be notified of idle state');
    unsub();

    // 1b. Mutation-proof contract: Chỉ 'ready' mới được chuyển sang 'idle'.
    // Tất cả các trạng thái khác ('loading', 'error', 'idle') tuyệt đối không bị biến đổi khi nhận 'idle_unloaded'.
    for (const st of ['loading', 'error', 'idle']) {
      kokoroClient.status = st;
      kokoroClient._handleWorkerMessage({ type: 'idle_unloaded' });
      assert.equal(kokoroClient.status, st, `Status must NOT change from ${st} when receiving idle_unloaded`);
    }

    // 2. Kiểm tra worker.onerror reset status về 'error'
    globalThis.window = globalThis;
    globalThis.Worker = class {
      constructor() {
        this.onmessage = null;
        this.onerror = null;
      }
      postMessage() {}
      terminate() {}
    };
    kokoroClient.worker = null;
    const worker = kokoroClient._ensureWorker();
    assert.ok(worker, '_ensureWorker must instantiate worker');
    assert.equal(typeof worker.onerror, 'function', 'worker.onerror must be attached');

    worker.onerror(new Error('Simulated worker crash'));
    assert.equal(kokoroClient.status, 'error', 'Status must be set to error on worker crash');
    assert.ok(kokoroClient.error?.includes('Simulated worker crash'), 'Error message must be captured');
  } finally {
    globalThis.window = origWindow;
    globalThis.Worker = origWorkerGlobal;
    globalThis.localStorage = origLocalStorage;
    kokoroClient.status = origStatus;
    kokoroClient.worker = origWorker;
    kokoroClient._initFailed = origInitFailed;
    kokoroClient.error = origError;
  }
});

test('P3 (Behavioral): downloadModelParallel executes parallel chunks and cleans up temp cache', async () => {
  const { downloadModelParallel } = await import('../src/services/parallelModelDownloader.js');
  const origCaches = globalThis.caches;
  const origFetch = globalThis.fetch;

  try {
    const tempStore = new Map();
    const finalStore = new Map();
    let tempCacheDeleted = false;

    globalThis.caches = {
      open: async (name) => {
        const store = name === 'transformers-cache' ? finalStore : tempStore;
        return {
          match: async (key) => store.get(key) || null,
          put: async (key, res) => {
            const buf = await res.arrayBuffer();
            store.set(key, {
              arrayBuffer: async () => buf,
              byteLength: buf.byteLength,
            });
          },
          delete: async (key) => tempStore.delete(key),
        };
      },
      delete: async (name) => {
        if (name === 'kokoro-chunks-temp') tempCacheDeleted = true;
        return true;
      },
    };

    globalThis.fetch = async (url, opts = {}) => {
      // Content-Length HEAD request
      if (opts.method === 'HEAD') {
        return {
          ok: true,
          status: 200,
          headers: {
            get: (h) => (h.toLowerCase() === 'content-length' ? '12' : null),
          },
        };
      }
      // Range requests for chunks
      const range = (opts.headers && (opts.headers.Range || opts.headers.range)) || '';
      const match = /bytes=(\d+)-(\d+)/.exec(range);
      const size = match ? (parseInt(match[2], 10) - parseInt(match[1], 10) + 1) : 2;
      const buf = new Uint8Array(size).buffer;
      return {
        ok: true,
        status: 206,
        headers: {
          get: (h) => null,
        },
        arrayBuffer: async () => buf,
      };
    };

    let progressCalled = false;
    const success = await downloadModelParallel({
      modelUrl: 'https://test.local/model.onnx',
      onProgress: (p) => {
        progressCalled = true;
      },
    });

    assert.equal(success, true, 'downloadModelParallel must return true on success');
    assert.ok(progressCalled, 'onProgress must be called during download');
    assert.ok(tempCacheDeleted, 'Temp cache must be deleted upon completion');
    assert.ok(finalStore.has('https://test.local/model.onnx'), 'Model must be saved to transformers-cache');
  } finally {
    globalThis.caches = origCaches;
    globalThis.fetch = origFetch;
  }
});

test('P4 (Behavioral): audioEngine falls back to Azure immediately on Kokoro idle', async () => {
  mockLocalStorage();
  const { AudioEngine } = await import('../src/services/audioEngine.js');
  const { kokoroClient } = await import('../src/services/kokoroClient.js');

  const engine = new AudioEngine();
  const origStatus = kokoroClient.status;
  let loadTriggered = false;
  const origLoad = kokoroClient.loadModel;

  try {
    kokoroClient.status = 'idle';
    kokoroClient.loadModel = async () => {
      loadTriggered = true;
      return true;
    };

    let azureCalled = false;
    let azurePayload = null;
    const origFetch = globalThis.fetch;
    const origAudio = globalThis.Audio;

    globalThis.Audio = class {
      constructor(src) {
        this.src = src;
        this.onended = null;
      }
      play() {
        queueMicrotask(() => { if (typeof this.onended === 'function') this.onended(); });
        return Promise.resolve();
      }
    };

    globalThis.fetch = async (url, opts = {}) => {
      if (String(url).includes('/api/tts')) {
        azureCalled = true;
        try {
          azurePayload = JSON.parse(opts.body);
        } catch (_) {}
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          arrayBuffer: async () => new ArrayBuffer(8),
          json: async () => ({}),
        };
      }
      return { ok: true, json: async () => ({}) };
    };

    try {
      await engine.play('test-idle-fallback');
      assert.ok(loadTriggered, 'Must trigger background loadModel() on idle');
      assert.ok(azureCalled, 'Must immediately fall back to Azure API');
      assert.equal(azurePayload?.text, 'test-idle-fallback', 'Payload text must match');
      assert.equal(azurePayload?.voice, 'en-GB-SoniaNeural', 'Must fallback to default Azure voice');
    } finally {
      globalThis.fetch = origFetch;
      globalThis.Audio = origAudio;
    }
  } finally {
    kokoroClient.status = origStatus;
    kokoroClient.loadModel = origLoad;
  }
});
