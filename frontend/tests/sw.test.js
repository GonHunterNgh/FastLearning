import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const swPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sw.js');

function loadServiceWorker({ search = '?v=test123' } = {}) {
  const listeners = {};
  const cacheStores = {};   // cacheName -> Map<url, response>
  let addedAssets = null;

  const makeCache = (name) => ({
    async addAll(urls) {
      addedAssets = urls;
      for (const u of urls) cacheStores[name].set(u, { ok: true, url: u });
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      cacheStores[name].set(key, res);
    },
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      return cacheStores[name].get(key) || null;
    },
  });

  const sandbox = {
    console,
    URL,
    Promise,
    self: {
      location: new URL(`https://app.local/sw.js${search}`),
      addEventListener(type, handler) { listeners[type] = handler; },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve(), matchAll: async () => [], openWindow: async () => null },
      registration: { showNotification: async () => {} },
    },
    caches: {
      async open(name) {
        if (!cacheStores[name]) cacheStores[name] = new Map();
        return makeCache(name);
      },
      async keys() { return Object.keys(cacheStores); },
      async delete(name) { delete cacheStores[name]; return true; },
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        for (const store of Object.values(cacheStores)) {
          if (store.has(key)) return store.get(key);
        }
        return null;
      },
    },
    fetch: async () => { throw new Error('fetch not stubbed for this test'); },
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(swPath, 'utf8'), sandbox);
  return {
    listeners,
    cacheStores,
    sandbox,
    getAddedAssets: () => addedAssets,
  };
}

function runWaitUntil(handler, eventExtra = {}) {
  let pending = null;
  handler({ waitUntil: (p) => { pending = p; }, ...eventExtra });
  return pending;
}

function callFetch(handler, request) {
  let responded = null;
  handler({ request, respondWith: (p) => { responded = p; } });
  return responded;
}

test('TDD: CACHE_NAME versioned theo query ?v=', async () => {
  const { listeners, cacheStores } = loadServiceWorker({ search: '?v=abc9' });
  await runWaitUntil(listeners.install);
  assert.ok(cacheStores['quizfast-abc9'], `Thiếu cache quizfast-abc9, có: ${Object.keys(cacheStores)}`);
});

test('TDD: precache list đúng shell prod, KHÔNG chứa /src/* dev path', async () => {
  const { listeners, getAddedAssets } = loadServiceWorker();
  await runWaitUntil(listeners.install);
  const assets = [...getAddedAssets()];
  assert.deepEqual(assets, ['/', '/index.html', '/manifest.json', '/favicon.svg']);
  assert.ok(!assets.includes('/src/main.jsx'));
  assert.ok(!assets.includes('/src/index.css'));
});

test('TDD: activate xoá cache version cũ, giữ cache version hiện tại và giữ nguyên transformers-cache / kokoro-voices khi deploy mới', async () => {
  const { listeners, cacheStores } = loadServiceWorker({ search: '?v=v2' });
  cacheStores['quizfast-v1'] = new Map();
  cacheStores['quizfast-v2'] = new Map();
  cacheStores['transformers-cache'] = new Map([['model', { ok: true }]]);
  cacheStores['kokoro-voices'] = new Map([['voice', { ok: true }]]);
  await runWaitUntil(listeners.activate);
  assert.ok(!cacheStores['quizfast-v1'], 'Cache cũ phải bị xoá');
  assert.ok(cacheStores['quizfast-v2'], 'Cache version hiện tại phải giữ');
  assert.ok(cacheStores['transformers-cache'], 'Model AI 290MB trong transformers-cache phải được giữ nguyên qua bản deploy mới');
  assert.ok(cacheStores['kokoro-voices'], 'Giọng đọc trong kokoro-voices phải được giữ nguyên qua bản deploy mới');
});

test('TDD: GET /api/* KHÔNG được respondWith (không cache, không can thiệp)', () => {
  const { listeners } = loadServiceWorker();
  const responded = callFetch(listeners.fetch, {
    url: 'https://app.local/api/tts/prefetch',
    method: 'GET',
    mode: 'cors',
  });
  assert.equal(responded, null, 'Request /api/* phải được SW bỏ qua hoàn toàn');
});

test('TDD: navigation trả về network trước, chỉ fallback cache khi offline', async () => {
  const sw = loadServiceWorker();
  await runWaitUntil(sw.listeners.install);

  const networkResp = { ok: true, status: 200, clone: () => ({ ok: true }) };
  sw.sandbox.fetch = async () => networkResp;

  const online = callFetch(sw.listeners.fetch, {
    url: 'https://app.local/lessons',
    method: 'GET',
    mode: 'navigate',
  });
  assert.strictEqual(await online, networkResp, 'Online phải trả network response');

  sw.sandbox.fetch = async () => { throw new Error('offline'); };
  const offline = callFetch(sw.listeners.fetch, {
    url: 'https://app.local/lessons',
    method: 'GET',
    mode: 'navigate',
  });
  const fallback = await offline;
  assert.ok(fallback && fallback.ok, 'Offline phải fallback cache /index.html');
});

test('TDD: offline route CHƯA từng thăm fallback đúng entry /index.html (không phải cache rác)', async () => {
  const sw = loadServiceWorker();
  await runWaitUntil(sw.listeners.install);
  const precache = sw.cacheStores['quizfast-test123'];
  assert.ok(precache.get('/index.html'), 'Thiếu entry precache /index.html');
  assert.ok(
    !precache.has('https://app.local/nonexistent'),
    '/nonexistent không được có sẵn trong cache (để chắc chắn không pass nhầm)'
  );

  sw.sandbox.fetch = async () => { throw new Error('offline'); };
  const responded = callFetch(sw.listeners.fetch, {
    url: 'https://app.local/nonexistent',
    method: 'GET',
    mode: 'navigate',
  });
  const res = await responded;
  assert.ok(res && res.ok, 'Offline phải fallback cache');
  assert.strictEqual(
    res,
    precache.get('/index.html'),
    'Response phải LÀ entry /index.html (match("/index.html")), không phải cache của route khác'
  );
  assert.equal(res.url, '/index.html');
});

test('TDD: static asset đã precache trả từ cache, không chạm network', async () => {
  const sw = loadServiceWorker();
  await runWaitUntil(sw.listeners.install);
  sw.sandbox.fetch = async () => { throw new Error('network phải không được gọi'); };
  const responded = callFetch(sw.listeners.fetch, {
    url: 'https://app.local/manifest.json',
    method: 'GET',
    mode: 'no-cors',
  });
  const res = await responded;
  assert.ok(res && res.ok);
});

test('TDD: notificationclick focus tab hiện có, gửi postMessage và gọi navigate', async () => {
  const sw = loadServiceWorker();
  let focused = false;
  let navigatedTo = null;
  let postedMessages = [];

  const mockClient = {
    focus: async () => { focused = true; },
    navigate: async (url) => { navigatedTo = url; },
    postMessage: (msg) => { postedMessages.push(msg); },
  };

  sw.sandbox.self.clients.matchAll = async () => [mockClient];

  let notifClosed = false;
  const mockNotification = {
    close: () => { notifClosed = true; },
    data: {
      url: '/?open_set=set-due-123',
      setId: 'set-due-123',
    },
  };

  await runWaitUntil(sw.listeners.notificationclick, { notification: mockNotification });

  assert.ok(notifClosed, 'Notification phải được đóng');
  assert.ok(focused, 'Tab phải được focus');
  assert.equal(navigatedTo, '/?open_set=set-due-123', 'Tab phải được điều hướng tới đúng URL');
  assert.equal(postedMessages.length, 1);
  assert.equal(postedMessages[0].type, 'NOTIFICATION_OPEN_SET');
  assert.equal(postedMessages[0].setId, 'set-due-123');
});

test('TDD: cross-origin GET (Google GSI, Wiktionary, HuggingFace) bị bỏ qua hoàn toàn, không cache chéo', () => {
  const sw = loadServiceWorker();
  const thirdPartyUrls = [
    'https://accounts.google.com/gsi/client',
    'https://en.wiktionary.org/api/rest_v1/page/definition/abandon',
    'https://huggingface.co/onnx-community/Kokoro-82M-ONNX/resolve/main/onnx/model_q4.onnx',
  ];
  for (const url of thirdPartyUrls) {
    const responded = callFetch(sw.listeners.fetch, {
      url,
      method: 'GET',
      mode: 'cors',
    });
    assert.equal(responded, null, `SW phải early-return cho cross-origin URL: ${url}`);
  }
});

test('TDD: dynamic same-origin route không rơi vào cache-first hay fallback url.pathname bị cắt query', async () => {
  const sw = loadServiceWorker();
  await runWaitUntil(sw.listeners.install);
  sw.cacheStores['quizfast-test123'].set('/tu-dien', { ok: true, url: '/tu-dien' });

  const dynamicResp = callFetch(sw.listeners.fetch, {
    url: 'https://app.local/tu-dien?q=abandon',
    method: 'GET',
    mode: 'cors',
  });
  assert.equal(dynamicResp, null, 'Dynamic non-navigation route không được SW cache-first');
});

test('TDD: hashed /assets/ dùng cache-first và cache 200 basic response mà không cắt query', async () => {
  const sw = loadServiceWorker();
  await runWaitUntil(sw.listeners.install);
  const netResp = {
    ok: true,
    status: 200,
    type: 'basic',
    clone: () => ({ ok: true, status: 200, type: 'basic', fromCache: true }),
  };
  let fetchCalls = 0;
  sw.sandbox.fetch = async () => {
    fetchCalls++;
    return netResp;
  };

  const assetUrl = 'https://app.local/assets/index-abc123.js';
  const first = await callFetch(sw.listeners.fetch, { url: assetUrl, method: 'GET', mode: 'cors' });
  assert.strictEqual(first, netResp);
  assert.equal(fetchCalls, 1);

  // Flush microtasks so cache.put completes
  await Promise.resolve();
  await Promise.resolve();

  const second = await callFetch(sw.listeners.fetch, { url: assetUrl, method: 'GET', mode: 'cors' });
  assert.equal(fetchCalls, 1, 'Lần 2 phải trả thẳng từ cache');
  assert.equal(second.fromCache, true);
});
