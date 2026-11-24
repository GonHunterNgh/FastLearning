import { test } from 'node:test';
import assert from 'node:assert/strict';

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const OLD_KEY = new Uint8Array(65).fill(7);
OLD_KEY[0] = 4;
const NEW_KEY = new Uint8Array(65).fill(9);
NEW_KEY[0] = 4;

function makeSub(endpoint, keyBytes) {
  const buf = keyBytes ? keyBytes.slice().buffer : null;
  return {
    options: { applicationServerKey: buf },
    unsubscribed: 0,
    async unsubscribe() {
      this.unsubscribed += 1;
      return true;
    },
    toJSON() {
      return { endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } };
    },
  };
}

// Dựng môi trường browser giả trước khi import module (import động để stub kịp áp dụng)
function setupBrowser({ existingKey }) {
  const existingSub = makeSub('https://push.old/endpoint', existingKey);
  const freshSub = makeSub('https://push.new/endpoint', NEW_KEY);
  const calls = { subscribed: 0, savedBodies: [] };
  const pushManager = {
    getSubscription: async () => existingSub,
    subscribe: async () => {
      calls.subscribed += 1;
      return freshSub;
    },
  };
  for (const [k, v] of Object.entries({
    window: {
      PushManager: function PushManager() {},
      Notification: { requestPermission: async () => 'granted' },
      atob: (s) => Buffer.from(s, 'base64').toString('binary'),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    navigator: { serviceWorker: { ready: Promise.resolve({ pushManager }) } },
    Notification: { requestPermission: async () => 'granted' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  })) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/push/public-key') return { ok: true, json: async () => ({ publicKey: b64url(NEW_KEY) }) };
    if (url === '/api/push/subscribe') {
      calls.savedBodies.push(JSON.parse(opts.body));
      return { ok: true };
    }
    throw new Error('unexpected fetch: ' + url);
  };
  return { existingSub, calls };
}

test('sub cũ khác VAPID key server -> huỷ sub cũ, đăng ký mới, lưu endpoint mới', async () => {
  const { existingSub, calls } = setupBrowser({ existingKey: OLD_KEY });
  const { requestAndSubscribePush } = await import('../src/services/pushNotification.js');
  const ok = await requestAndSubscribePush();
  assert.equal(ok, true);
  assert.equal(existingSub.unsubscribed, 1);
  assert.equal(calls.subscribed, 1);
  assert.equal(calls.savedBodies.at(-1).endpoint, 'https://push.new/endpoint');
});

test('sub cũ cùng VAPID key -> giữ nguyên, không đăng ký lại', async () => {
  const { existingSub, calls } = setupBrowser({ existingKey: NEW_KEY });
  const { requestAndSubscribePush } = await import('../src/services/pushNotification.js');
  const ok = await requestAndSubscribePush();
  assert.equal(ok, true);
  assert.equal(existingSub.unsubscribed, 0);
  assert.equal(calls.subscribed, 0);
  assert.equal(calls.savedBodies.at(-1).endpoint, 'https://push.old/endpoint');
});

test('sub cũ không có applicationServerKey -> coi như khác key, đăng ký lại', async () => {
  const { existingSub, calls } = setupBrowser({ existingKey: null });
  const { requestAndSubscribePush } = await import('../src/services/pushNotification.js');
  const ok = await requestAndSubscribePush();
  assert.equal(ok, true);
  assert.equal(existingSub.unsubscribed, 1);
  assert.equal(calls.subscribed, 1);
});

test('requestAndSubscribePush retries on /api/push/subscribe transient failure', async () => {
  const { calls } = setupBrowser({ existingKey: NEW_KEY });
  let attempts = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/push/subscribe') {
      attempts++;
      if (attempts === 1) {
        return { ok: false, status: 500 };
      }
      return { ok: true, status: 200 };
    }
    return originalFetch(url, opts);
  };

  const { requestAndSubscribePush } = await import('../src/services/pushNotification.js');
  const ok = await requestAndSubscribePush();
  assert.equal(ok, true);
  assert.equal(attempts, 2);
});

test('requestAndSubscribePush throws after retries exhausted on persistent failure', async () => {
  const { calls } = setupBrowser({ existingKey: NEW_KEY });
  let attempts = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/push/subscribe') {
      attempts++;
      return { ok: false, status: 500 };
    }
    return originalFetch(url, opts);
  };

  const { requestAndSubscribePush } = await import('../src/services/pushNotification.js');
  await assert.rejects(
    async () => {
      await requestAndSubscribePush();
    },
    /Đăng ký subscription với máy chủ thất bại/
  );
  assert.equal(attempts, 3); // initial + 2 retries
});

test('Ticket 04: 409 conflict on /api/push/subscribe automatically unsubscribes stale endpoint and rotates to a new subscription', async () => {
  const { existingSub, calls } = setupBrowser({ existingKey: NEW_KEY });
  const originalFetch = globalThis.fetch;
  let subscribeCalls = 0;

  globalThis.fetch = async (url, opts) => {
    if (url === '/api/push/subscribe') {
      subscribeCalls++;
      const body = JSON.parse(opts.body);
      calls.savedBodies.push(body);
      if (subscribeCalls === 1) {
        // Server says old endpoint is still owned by user A -> 409 Conflict
        return { ok: false, status: 409 };
      }
      return { ok: true, status: 200 };
    }
    return originalFetch(url, opts);
  };

  const { requestAndSubscribePush } = await import('../src/services/pushNotification.js');
  const ok = await requestAndSubscribePush();
  assert.equal(ok, true);
  assert.equal(existingSub.unsubscribed, 1, 'Stale owned endpoint must be unsubscribed on 409');
  assert.equal(calls.subscribed, 1, 'New subscription must be created on 409 rotation');
  assert.equal(calls.savedBodies[0].endpoint, 'https://push.old/endpoint');
  assert.equal(calls.savedBodies[1].endpoint, 'https://push.new/endpoint');
});

test('Ticket 04: detachPushSubscriptionOnLogout detaches via server + browser, handles offline truthfully, and never stores credentials', async () => {
  const { existingSub } = setupBrowser({ existingKey: NEW_KEY });
  const ls = new Map();
  globalThis.localStorage = {
    getItem: (k) => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: (k) => ls.delete(k),
  };

  const detachCalls = [];
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/push/unsubscribe') {
      detachCalls.push({ auth: opts.headers?.Authorization, body: JSON.parse(opts.body) });
      return { ok: true, status: 200 };
    }
    return { ok: true, status: 200 };
  };

  const { detachPushSubscriptionOnLogout } = await import('../src/services/pushNotification.js');

  // 1. Online logout with captured credentials detaches both server and browser
  const resOnline = await detachPushSubscriptionOnLogout({ token: 'captured-token-A', userId: 101 });
  assert.equal(resOnline.detached, true);
  assert.equal(resOnline.serverDetached, true);
  assert.equal(resOnline.browserUnsubscribed, true);
  assert.equal(detachCalls.length, 1);
  assert.equal(detachCalls[0].auth, 'Bearer captured-token-A');
  assert.equal(detachCalls[0].body.endpoint, 'https://push.old/endpoint');
  assert.equal(ls.size, 0, 'Must never persist captured credentials in localStorage for retry');

  // 2. Offline / total failure (both fetch and browser unsubscribe fail) must NOT claim detached: true
  const failingSub = {
    options: { applicationServerKey: NEW_KEY.slice().buffer },
    async unsubscribe() {
      throw new Error('Browser unsubscribe failed');
    },
    toJSON() {
      return { endpoint: 'https://push.old/endpoint', keys: { p256dh: 'p', auth: 'a' } };
    },
  };
  globalThis.navigator = {
    serviceWorker: {
      ready: Promise.resolve({
        pushManager: {
          getSubscription: async () => failingSub,
        },
      }),
    },
  };
  globalThis.fetch = async () => {
    throw new Error('Offline network error');
  };

  const resFailed = await detachPushSubscriptionOnLogout({ token: 'captured-token-A', userId: 101 });
  assert.equal(resFailed.detached, false, 'Must not claim detached when both server and browser unsubscribe fail');
  assert.equal(resFailed.serverDetached, false);
  assert.equal(resFailed.browserUnsubscribed, false);
});


