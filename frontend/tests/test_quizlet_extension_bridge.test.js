import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  detectQuizFastExtension,
  scrapeQuizletViaExtension,
} from '../src/services/extensionBridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const contentPath = path.join(repoRoot, 'extension', 'src', 'content.js');
const backgroundPath = path.join(repoRoot, 'extension', 'src', 'background.js');
const importModalPath = path.join(repoRoot, 'frontend', 'src', 'components', 'ImportModal.jsx');
const batchQueuePath = path.join(repoRoot, 'frontend', 'src', 'hooks', 'useBackgroundImportQueue.js');
const contentSource = readFileSync(contentPath, 'utf8');

function withMockWindow(fn) {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const listeners = new Set();
  const posted = [];

  const mockWindow = {
    location: { origin: 'https://quizfast.nntz.tech' },
    addEventListener(type, cb) {
      if (type === 'message') listeners.add(cb);
    },
    removeEventListener(type, cb) {
      if (type === 'message') listeners.delete(cb);
    },
    postMessage(data, targetOrigin) {
      posted.push({ data, targetOrigin });
    },
    dispatchMessage(data, source = mockWindow) {
      for (const cb of Array.from(listeners)) {
        cb({ source, data });
      }
    },
  };
  const mockDocument = {
    documentElement: { dataset: {} },
  };

  globalThis.window = mockWindow;
  globalThis.document = mockDocument;
  return Promise.resolve()
    .then(() => fn({ mockWindow, mockDocument, posted, listeners }))
    .finally(() => {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    });
}

test('extensionBridge: detectQuizFastExtension reads dataset version fast path', async () => {
  await withMockWindow(async ({ mockDocument }) => {
    mockDocument.documentElement.dataset.quizfastExtensionVersion = '1.7.0';
    const res = await detectQuizFastExtension(100);
    assert.deepEqual(res, { available: true, version: '1.7.0' });
  });
});

test('extensionBridge: detectQuizFastExtension resolves via PING_EXTENSION / PONG_EXTENSION', async () => {
  await withMockWindow(async ({ mockWindow, posted }) => {
    const promise = detectQuizFastExtension(200);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].data.source, 'QUIZFAST_WEB');
    assert.equal(posted[0].data.type, 'PING_EXTENSION');
    mockWindow.dispatchMessage({
      source: 'QUIZFAST_EXT',
      type: 'PONG_EXTENSION',
      requestId: posted[0].data.requestId,
      version: '1.7.0',
    });
    const res = await promise;
    assert.deepEqual(res, { available: true, version: '1.7.0' });
  });
});

test('extensionBridge: detectQuizFastExtension returns unavailable on timeout', async () => {
  await withMockWindow(async ({ listeners }) => {
    const res = await detectQuizFastExtension(30);
    assert.deepEqual(res, { available: false, version: null });
    assert.equal(listeners.size, 0, 'must clean up message listener on timeout');
  });
});

test('extensionBridge: scrapeQuizletViaExtension resolves title and cards', async () => {
  await withMockWindow(async ({ mockWindow, posted }) => {
    const url = 'https://quizlet.com/vn/847570547/bt18-flash-cards/';
    const promise = scrapeQuizletViaExtension(url, 300);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].data.type, 'SCRAPE_QUIZLET_VIA_EXTENSION');
    assert.equal(posted[0].data.url, url);

    mockWindow.dispatchMessage({
      source: 'QUIZFAST_EXT',
      type: 'SCRAPE_QUIZLET_RESULT',
      requestId: posted[0].data.requestId,
      ok: true,
      title: 'BT18 Vocab',
      cards: [{ term: 'abandon', definition: 'từ bỏ' }],
    });

    const res = await promise;
    assert.equal(res.title, 'BT18 Vocab');
    assert.deepEqual(res.cards, [{ term: 'abandon', definition: 'từ bỏ' }]);
  });
});

test('extensionBridge: scrapeQuizletViaExtension rejects on error and timeout', async () => {
  await withMockWindow(async ({ mockWindow, posted }) => {
    const p1 = scrapeQuizletViaExtension('https://quizlet.com/123/test/', 300);
    mockWindow.dispatchMessage({
      source: 'QUIZFAST_EXT',
      type: 'SCRAPE_QUIZLET_RESULT',
      requestId: posted[0].data.requestId,
      ok: false,
      error: 'Không tìm thấy thẻ',
    });
    await assert.rejects(p1, /Không tìm thấy thẻ/);

    const p2 = scrapeQuizletViaExtension('https://quizlet.com/123/test/', 30);
    await assert.rejects(p2, /Quá thời gian chờ/);
  });
});

function loadContentSandbox({
  origin = 'https://quizlet.com',
  hostname = 'quizlet.com',
  pathname = '/vn/847570547/bt18-flash-cards/',
  title = 'BT18 Flashcards | Quizlet',
  nextData = null,
  domCards = [],
  ldJson = null,
  challengeSelector = false,
  router = () => ({ ok: true }),
} = {}) {
  const sent = [];
  const messageListeners = [];
  const winHandlers = {};
  const posted = [];
  const appended = [];

  const createShadowHost = () => {
    const shadowEls = new Map();
    const shadow = {
      innerHTML: '',
      getElementById(id) {
        if (!shadowEls.has(id)) {
          const handlers = {};
          shadowEls.set(id, {
            id,
            disabled: false,
            textContent: '',
            innerHTML: '',
            classList: { add() {}, remove() {} },
            addEventListener(t, fn) { (handlers[t] ||= []).push(fn); },
            click() { (handlers.click || []).forEach((fn) => fn()); },
          });
        }
        return shadowEls.get(id);
      },
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    return {
      id: '',
      style: { cssText: '' },
      attachShadow: () => shadow,
      remove() {},
      _shadow: shadow,
    };
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    location: {
      origin,
      hostname,
      host: hostname,
      pathname,
      href: `${origin}${pathname}`,
      protocol: origin.startsWith('https:') ? 'https:' : 'http:',
    },
    localStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
    document: {
      title,
      cookie: '',
      activeElement: null,
      body: {},
      documentElement: {
        dataset: {},
        appendChild(el) { appended.push(el); },
      },
      getElementById(id) {
        if (id === '__NEXT_DATA__' && nextData) {
          return { textContent: JSON.stringify(nextData) };
        }
        if (id === 'quizfast-import-fab-host') {
          return appended.find((e) => e.id === 'quizfast-import-fab-host') || null;
        }
        return null;
      },
      querySelector(sel) {
        if (challengeSelector && (sel === '#challenge-running' || sel === '.px-captcha')) return {};
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '.SetPageTerms-term' && domCards.length) {
          return domCards.map((c) => ({
            querySelector(s) {
              if (s === '.SetPageTerm-wordText') return { textContent: c.term };
              if (s === '.SetPageTerm-definitionText') return { textContent: c.definition };
              return null;
            },
          }));
        }
        if (sel === 'script[type="application/ld+json"]' && ldJson) {
          return [{ textContent: JSON.stringify(ldJson) }];
        }
        return [];
      },
      createElement: () => createShadowHost(),
      addEventListener() {},
    },
    window: {
      location: { origin },
      innerWidth: 1280,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      addEventListener(type, fn) { (winHandlers[type] ||= []).push(fn); },
      postMessage(data, targetOrigin) { posted.push({ data, targetOrigin }); },
      open() {},
      getSelection: () => null,
    },
    chrome: {
      runtime: {
        id: 'test-ext-id',
        lastError: null,
        sendMessage(msg, cb) {
          sent.push(msg);
          const res = router(msg);
          if (cb) cb(res);
          return Promise.resolve(res);
        },
        onMessage: {
          addListener(fn) { messageListeners.push(fn); },
        },
      },
      storage: { onChanged: { addListener() {} } },
    },
  };
  sandbox.window.top = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(contentSource, sandbox);

  const callOnMessage = (msg) =>
    new Promise((resolve) => {
      for (const fn of messageListeners) {
        fn(msg, { id: 'test-ext-id' }, resolve);
      }
    });

  return { sandbox, sent, winHandlers, posted, appended, callOnMessage };
}

test('content.js: EXTRACT_QUIZLET_SET extracts via __NEXT_DATA__ and mounts Flow A FAB on quizlet set page', async () => {
  const reduxState = {
    setPage: { set: { title: 'IELTS Unit 1' } },
    studyModesCommon: {
      studiableData: {
        studiableItems: [
          {
            cardSides: [
              { label: 'word', media: [{ type: 1, plainText: 'mitigate' }] },
              { label: 'definition', media: [{ type: 1, plainText: 'giảm nhẹ' }] },
            ],
          },
          {
            cardSides: [
              { label: 'word', media: [{ type: 1, plainText: 'resilient' }] },
              { label: 'definition', media: [{ type: 1, plainText: 'kiên cường' }] },
            ],
          },
        ],
      },
    },
  };

  const ctx = loadContentSandbox({
    nextData: { props: { pageProps: { dehydratedReduxStateKey: JSON.stringify(reduxState) } } },
  });

  const fab = ctx.appended.find((el) => el.id === 'quizfast-import-fab-host');
  assert.ok(fab, 'Flow A FAB must be mounted on quizlet.com study set page');

  const res = await ctx.callOnMessage({ type: 'EXTRACT_QUIZLET_SET' });
  assert.equal(res.ok, true);
  assert.equal(res.title, 'IELTS Unit 1');
  assert.equal(res.isChallenge, false);
  assert.deepEqual(JSON.parse(JSON.stringify(res.cards)), [
    { term: 'mitigate', definition: 'giảm nhẹ' },
    { term: 'resilient', definition: 'kiên cường' },
  ]);
});

test('content.js: EXTRACT_QUIZLET_SET falls back to DOM and ld+json and detects Cloudflare challenge', async () => {
  const domCtx = loadContentSandbox({
    domCards: [{ term: 'alleviate', definition: 'làm dịu bớt' }],
  });
  const domRes = await domCtx.callOnMessage({ type: 'EXTRACT_QUIZLET_SET' });
  assert.equal(domRes.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(domRes.cards)), [{ term: 'alleviate', definition: 'làm dịu bớt' }]);

  const ldCtx = loadContentSandbox({
    ldJson: {
      '@type': 'Quiz',
      name: 'LD Set',
      hasPart: [{ text: 'ubiquitous', acceptedAnswer: { text: 'phổ biến khắp nơi' } }],
    },
  });
  const ldRes = await ldCtx.callOnMessage({ type: 'EXTRACT_QUIZLET_SET' });
  assert.equal(ldRes.ok, true);
  assert.equal(ldRes.title, 'LD Set');
  assert.deepEqual(JSON.parse(JSON.stringify(ldRes.cards)), [{ term: 'ubiquitous', definition: 'phổ biến khắp nơi' }]);

  const chalCtx = loadContentSandbox({
    title: 'Just a moment...',
    challengeSelector: true,
  });
  const chalRes = await chalCtx.callOnMessage({ type: 'EXTRACT_QUIZLET_SET' });
  assert.equal(chalRes.ok, false);
  assert.equal(chalRes.isChallenge, true);
});

test('content.js: Flow B bridge sets dataset version and relays PING_EXTENSION & SCRAPE_QUIZLET_VIA_EXTENSION', () => {
  const ctx = loadContentSandbox({
    origin: 'http://localhost:5173',
    hostname: 'localhost',
    pathname: '/home',
    title: 'QuizFast',
    router: (msg) => {
      if (msg.type === 'SCRAPE_QUIZLET_URL_IN_TAB') {
        return { ok: true, title: 'Scraped Set', cards: [{ term: 'apple', definition: 'quả táo' }] };
      }
      return { ok: true };
    },
  });

  assert.equal(ctx.sandbox.document.documentElement.dataset.quizfastExtensionVersion, '1.7.1');
  assert.equal(
    ctx.appended.some((el) => el.id === 'quizfast-import-fab-host'),
    false,
    'Flow A FAB must NOT mount on QuizFast pages',
  );

  for (const fn of ctx.winHandlers.message || []) {
    fn({
      source: ctx.sandbox.window,
      data: { source: 'QUIZFAST_WEB', type: 'PING_EXTENSION', requestId: 'req-1' },
    });
    fn({
      source: ctx.sandbox.window,
      data: {
        source: 'QUIZFAST_WEB',
        type: 'SCRAPE_QUIZLET_VIA_EXTENSION',
        requestId: 'req-2',
        url: 'https://quizlet.com/vn/847570547/bt18-flash-cards/',
      },
    });
  }

  const pong = ctx.posted.find((p) => p.data.type === 'PONG_EXTENSION');
  assert.deepEqual(JSON.parse(JSON.stringify(pong?.data)), {
    source: 'QUIZFAST_EXT',
    type: 'PONG_EXTENSION',
    requestId: 'req-1',
    version: '1.7.1',
  });

  const scrapeRes = ctx.posted.find((p) => p.data.type === 'SCRAPE_QUIZLET_RESULT');
  assert.equal(scrapeRes?.data.ok, true);
  assert.equal(scrapeRes?.data.requestId, 'req-2');
  assert.equal(scrapeRes?.data.title, 'Scraped Set');
  assert.deepEqual(JSON.parse(JSON.stringify(scrapeRes?.data.cards)), [{ term: 'apple', definition: 'quả táo' }]);
});

test('ImportModal.jsx: wires extensionBridge first with VPS fallback, 4-step guide, copy button, recheck & error-banner actions', () => {
  const src = readFileSync(importModalPath, 'utf8');
  assert.match(src, /import\s*\{\s*detectQuizFastExtension,\s*scrapeQuizletViaExtension\s*\}\s*from\s*'\.\.\/services\/extensionBridge'/);
  assert.match(src, /detectQuizFastExtension\(/);
  assert.match(src, /scrapeQuizletViaExtension\(targetUrl,\s*60000,\s*runController\.signal\)/);
  assert.match(src, /enqueueQuizletImport\(/);
  assert.match(src, /⚡ Tải Extension \(Nhập 1 chạm\)/);
  assert.match(src, /href="\/extension\/"/);
  assert.match(src, /📋 Dán text Quizlet ngay/);
  // Beginner-proof 4-step guide + copy chrome://extensions + recheck
  assert.match(src, /Hướng dẫn cài Extension nhập Quizlet 1 chạm/);
  assert.match(src, /href="\/extension\/quizfast-extension\.zip\?v=1\.7\.1"/);
  assert.match(src, /Copy chrome:\/\/extensions/);
  assert.match(src, /recheckExtension/);
  assert.match(src, /🔄 Kiểm tra lại/);
  assert.match(src, /📋 Dùng cách Dán text \(cho điện thoại\)/);
});

test('useBackgroundImportQueue.js: wires sequential extension batch scrape with 2500ms pacing and VPS fallback', () => {
  const src = readFileSync(batchQueuePath, 'utf8');
  assert.match(src, /import\s*\{\s*detectQuizFastExtension,\s*scrapeQuizletViaExtension\s*\}\s*from\s*'\.\.\/services\/extensionBridge\.js'/);
  assert.match(src, /detectQuizFastExtension\(300\)/);
  assert.match(src, /scrapeQuizletViaExtension\(item\.quizletUrl,\s*60000,\s*abortController\.signal\)/);
  assert.match(src, /2500/);
  assert.match(src, /enqueueQuizletImport\(/);
});

// Helper to run background.js SCRAPE_QUIZLET_URL_IN_TAB in an isolated module environment
async function setupBackgroundHarness() {
  const store = new Map();
  let messageListener = null;
  let fetchHandler = async () => ({ ok: false, status: 403, text: async () => '' });
  const createdTabs = [];
  const removedTabs = [];
  let tabSendHandler = () => null;

  const prevFetch = globalThis.fetch;
  const prevChrome = globalThis.chrome;

  globalThis.fetch = async (url, opts) => fetchHandler(url, opts);
  globalThis.chrome = {
    storage: {
      local: {
        async get(keys) {
          if (keys == null) return Object.fromEntries(store);
          const list = typeof keys === 'string' ? [keys] : keys;
          const out = {};
          for (const k of list) if (store.has(k)) out[k] = store.get(k);
          return out;
        },
        async set(obj) { for (const [k, v] of Object.entries(obj)) store.set(k, v); },
        async remove(keys) { for (const k of [].concat(keys)) store.delete(k); },
      },
      session: {
        async get() { return {}; },
        async set() {},
        async remove() {},
      },
    },
    runtime: {
      id: 'test-bg-ext-id',
      lastError: null,
      onMessage: { addListener: (fn) => { messageListener = fn; } },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
    },
    contextMenus: { removeAll(cb) { if (cb) cb(); }, create() {}, onClicked: { addListener() {} } },
    notifications: { create() {} },
    tabs: {
      async create(opts) {
        const tab = { id: 100 + createdTabs.length + 1, status: 'complete', ...opts };
        createdTabs.push(tab);
        return tab;
      },
      async get(id) {
        return createdTabs.find((t) => t.id === id) || { id, status: 'complete' };
      },
      async remove(id) {
        removedTabs.push(id);
      },
      async update() {},
      onUpdated: { addListener() {}, removeListener() {} },
      sendMessage(tabId, msg, cb) {
        const res = tabSendHandler(tabId, msg);
        if (cb) cb(res);
        return Promise.resolve(res);
      },
    },
  };

  await import(`${backgroundPath}?t=${Date.now()}-${Math.random()}`);

  const send = (msg, sender = { id: 'test-bg-ext-id', url: 'https://quizfast.nntz.tech/home' }) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('background sendResponse timeout')), 4000);
      messageListener(msg, sender, (r) => { clearTimeout(t); resolve(r); });
    });

  return {
    send,
    createdTabs,
    removedTabs,
    setFetch(fn) { fetchHandler = fn; },
    setTabSend(fn) { tabSendHandler = fn; },
    cleanup() {
      if (prevFetch === undefined) delete globalThis.fetch;
      else globalThis.fetch = prevFetch;
      if (prevChrome === undefined) delete globalThis.chrome;
      else globalThis.chrome = prevChrome;
    },
  };
}

function makeNextDataHtml({ title = 'Unit 1', numTerms = 2, cards = [] }) {
  const reduxState = {
    setPage: { set: { title, numTerms } },
    studyModesCommon: {
      studiableData: {
        studiableItems: cards.map((c) => ({
          cardSides: [
            { label: 'word', media: [{ type: 1, plainText: c.term }] },
            { label: 'definition', media: [{ type: 1, plainText: c.definition }] },
          ],
        })),
      },
    },
  };
  const nextData = {
    props: {
      pageProps: {
        dehydratedReduxStateKey: JSON.stringify(reduxState),
      },
    },
  };
  return `<!doctype html><html><head><title>${title} Flashcards | Quizlet</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;
}

test('background.js: Tier-1 silent fetch extracts complete __NEXT_DATA__ with 0 tabs created', async () => {
  const h = await setupBackgroundHarness();
  try {
    h.setFetch(async (url, opts) => {
      assert.equal(opts?.credentials, 'include');
      return {
        ok: true,
        status: 200,
        text: async () =>
          makeNextDataHtml({
            title: 'IELTS Core',
            numTerms: 2,
            cards: [
              { term: 'mitigate', definition: 'giảm nhẹ' },
              { term: 'resilient', definition: 'kiên cường' },
            ],
          }),
      };
    });

    const res = await h.send({
      type: 'SCRAPE_QUIZLET_URL_IN_TAB',
      url: 'https://quizlet.com/vn/847570547/ielts-core-flash-cards/',
    });

    assert.equal(res.ok, true);
    assert.equal(res.mode, 'silent_fetch');
    assert.equal(res.title, 'IELTS Core');
    assert.deepEqual(res.cards, [
      { term: 'mitigate', definition: 'giảm nhẹ' },
      { term: 'resilient', definition: 'kiên cường' },
    ]);
    assert.equal(h.createdTabs.length, 0, 'Tier-1 silent fetch must NOT open any tab');
  } finally {
    h.cleanup();
  }
});

test('background.js: falls back to Tier-2 tab when Tier-1 fetch returns 403 or incomplete preview', async () => {
  const h = await setupBackgroundHarness();
  try {
    // Case 1: HTTP 403 challenge -> falls back to Tier-2 tab
    h.setFetch(async () => ({ ok: false, status: 403, text: async () => '<html>Just a moment...</html>' }));
    h.setTabSend(() => ({
      ok: true,
      title: 'Tab Fallback Set',
      cards: [{ term: 'abandon', definition: 'từ bỏ' }],
    }));

    const res403 = await h.send({
      type: 'SCRAPE_QUIZLET_URL_IN_TAB',
      url: 'https://quizlet.com/vn/111111/test-403-flash-cards/',
    });
    assert.equal(res403.ok, true);
    assert.equal(res403.title, 'Tab Fallback Set');
    assert.equal(h.createdTabs.length, 1, 'must open Tier-2 tab on 403');
    assert.equal(h.removedTabs.length, 1, 'must close Tier-2 tab after extraction');

    // Case 2: Incomplete preview (1/20 terms) -> falls back to Tier-2 tab
    h.setFetch(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        makeNextDataHtml({
          title: 'Preview Set',
          numTerms: 20,
          cards: [{ term: 'only-one', definition: 'chỉ có 1 thẻ' }],
        }),
    }));
    h.setTabSend(() => ({
      ok: true,
      title: 'Full Tab Set',
      cards: [
        { term: 'card-1', definition: 'nghĩa 1' },
        { term: 'card-2', definition: 'nghĩa 2' },
      ],
    }));

    const resIncomplete = await h.send({
      type: 'SCRAPE_QUIZLET_URL_IN_TAB',
      url: 'https://quizlet.com/vn/222222/test-preview-flash-cards/',
    });
    assert.equal(resIncomplete.ok, true);
    assert.equal(resIncomplete.title, 'Full Tab Set');
    assert.equal(h.createdTabs.length, 2, 'must fall back to Tier-2 tab when Tier-1 preview is incomplete');
    assert.equal(h.removedTabs.length, 2);
  } finally {
    h.cleanup();
  }
});
