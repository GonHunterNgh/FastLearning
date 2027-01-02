import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const bgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'background.js');

const store = new Map();
const listeners = {};
let fetchRouter = async () => ({ status: 404, json: async () => ({}) });
const fetchCalls = [];

globalThis.fetch = async (url, opts) => {
  fetchCalls.push({ url, opts });
  return fetchRouter(url, opts);
};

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
  },
  runtime: {
    id: 'test-quizfast-ext-id',
    onMessage: { addListener: (fn) => { listeners.message = fn; } },
    onInstalled: { addListener() {} },
    onStartup: { addListener() {} },
  },
  contextMenus: { removeAll(cb) { if (cb) cb(); }, create() {}, onClicked: { addListener() {} } },
  notifications: { create() {} },
  tabs: {
    query: async () => [],
    sendMessage: (tabId, msg, cb) => { if (cb) cb(null); return Promise.resolve(null); },
  },
};

await import(bgPath);

function send(msg, sender = { id: chrome.runtime.id, url: `chrome-extension://${chrome.runtime.id}/src/popup.html` }) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('sendResponse timeout')), 3000);
    listeners.message(msg, sender, (r) => { clearTimeout(t); resolve(r); });
  });
}

function seed(obj) {
  store.clear();
  for (const [k, v] of Object.entries(obj)) store.set(k, v);
}

function resetChromeSources() {
  chrome.tabs.query = async () => [];
  chrome.tabs.sendMessage = (tabId, msg, cb) => { if (cb) cb(null); return Promise.resolve(null); };
  fetchCalls.length = 0;
  fetchRouter = async () => ({ status: 404, json: async () => ({}) });
}

const CONTEXT_KEYS = ['qfTargetSetId', 'qfTargetSetTitle', 'qfApiBase', 'qfDetectedOrigin'];
const extensionToken = (sub) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub, purpose: 'extension' })).toString('base64url')}.fixture`;

test('TDD: LOGOUT xóa sạch token + bộ từ đích + apiBase + origin detected', async () => {
  resetChromeSources();
  seed({
    qfToken: 't', qfUsername: 'u',
    qfDetectedWebToken: 'wt', qfDetectedWebUser: { username: 'u' },
    qfTargetSetId: 's1', qfTargetSetTitle: 'Bộ A',
    qfApiBase: 'https://quizfast.nntz.tech', qfDetectedOrigin: 'https://quizfast.nntz.tech',
  });
  const res = await send({ type: 'LOGOUT' });
  assert.equal(res.ok, true);
  for (const k of ['qfToken', 'qfUsername', 'qfDetectedWebToken', 'qfDetectedWebUser', ...CONTEXT_KEYS]) {
    assert.equal(store.has(k), false, `LOGOUT phải xóa ${k} để đổi account không dính dữ liệu user cũ`);
  }
});

test('TDD: AUTO_CONNECT ưu tiên token LIVE từ tab đang mở hơn token cache cũ', async () => {
  resetChromeSources();
  seed({ qfDetectedWebToken: 'stale', qfDetectedOrigin: 'https://quizfast.nntz.tech' });
  chrome.tabs.query = async () => [{ id: 7 }];
  chrome.tabs.sendMessage = (tabId, msg, cb) => {
    const res = { token: 'fresh', user: { username: 'freshuser' }, origin: 'https://quizfast.nntz.tech' };
    if (cb) cb(res);
    return Promise.resolve(res);
  };
  fetchRouter = async (url, opts) => {
    if (url.endsWith('/api/extension/pair/quick-token')) {
      if (opts.headers.Authorization === 'Bearer fresh') return { status: 200, json: async () => ({ access_token: extensionToken('fresh-user'), username: 'freshuser' }) };
      return { status: 401, json: async () => ({}) };
    }
    return { status: 404, json: async () => ({}) };
  };
  const res = await send({ type: 'AUTO_CONNECT' });
  assert.equal(res.ok, true, 'token live trong tab qua tabs.sendMessage phải thắng token cache cũ');
  const quickCalls = fetchCalls.filter((c) => c.url.endsWith('/api/extension/pair/quick-token'));
  assert.equal(quickCalls[0].opts.headers.Authorization, 'Bearer fresh', 'phải thử token live TRƯỚC token cache');
  assert.equal(store.get('qfToken'), extensionToken('fresh-user'));
});

test('TDD: AUTO_CONNECT token đầu 401 thì thử nguồn tiếp theo (tab -> transient candidate)', async () => {
  resetChromeSources();
  // Candidate hợp lệ được gửi từ SYNC_QUIZFAST_ACCOUNT trước đó
  await send({
    type: 'SYNC_QUIZFAST_ACCOUNT',
    token: 'good-candidate-token',
    user: { username: 'candidateuser' },
    origin: 'https://quizfast.nntz.tech'
  }, { id: chrome.runtime.id, frameId: 0, url: 'https://quizfast.nntz.tech/home' });
  chrome.tabs.query = async () => [{ id: 7 }];
  chrome.tabs.sendMessage = (tabId, msg, cb) => {
    const res = { token: 'bad-tab-token', user: null, origin: 'https://quizfast.nntz.tech' };
    if (cb) cb(res);
    return Promise.resolve(res);
  };
  fetchRouter = async (url, opts) => {
    if (url.endsWith('/api/extension/pair/quick-token')) {
      if (opts.headers.Authorization === 'Bearer good-candidate-token') return { status: 200, json: async () => ({ access_token: extensionToken('candidate-user'), username: 'candidateuser' }) };
      return { status: 401, json: async () => ({}) };
    }
    return { status: 404, json: async () => ({}) };
  };
  const res = await send({ type: 'AUTO_CONNECT' });
  assert.equal(res.ok, true, '401 ở token tab không được dừng cả chuỗi — phải thử tiếp candidate');
  assert.equal(res.username, 'candidateuser');
  assert.equal(store.get('qfToken'), extensionToken('candidate-user'));
});

test('TDD: SAVE bị 401 xóa luôn bộ từ đích + apiBase cũ (không chỉ qfToken)', async () => {
  resetChromeSources();
  seed({
    qfToken: 'expired', qfUsername: 'u',
    qfTargetSetId: 's1', qfTargetSetTitle: 'Bộ A',
    qfApiBase: 'https://quizfast.nntz.tech', qfDetectedOrigin: 'https://quizfast.nntz.tech',
  });
  fetchRouter = async () => ({ status: 401, json: async () => ({}) });
  const res = await send({ type: 'SAVE', payload: { mode: 'word', term: 'hello', lemma: 'hello' } });
  assert.equal(res.needLogin, true);
  for (const k of CONTEXT_KEYS) {
    assert.equal(store.has(k), false, `401 phải xóa ${k} để lần kết nối sau không lưu nhầm bộ của user cũ`);
  }
});

test('TDD: SETS_LIST bị 401 xóa luôn bộ từ đích + apiBase cũ', async () => {
  resetChromeSources();
  seed({
    qfToken: 'expired', qfUsername: 'u',
    qfTargetSetId: 's1', qfTargetSetTitle: 'Bộ A',
    qfApiBase: 'https://quizfast.nntz.tech', qfDetectedOrigin: 'https://quizfast.nntz.tech',
  });
  fetchRouter = async () => ({ status: 401, json: async () => ({}) });
  const res = await send({ type: 'SETS_LIST' });
  assert.equal(res.needLogin, true);
  for (const k of CONTEXT_KEYS) {
    assert.equal(store.has(k), false, `401 phải xóa ${k}`);
  }
});

test('target selections remain separate across accounts and restore on return', async () => {
  resetChromeSources();
  seed({qfToken:extensionToken('one'),qfApiBase:'https://quizfast.nntz.tech'});
  await send({type:'SET_TARGET',setId:'one',setTitle:'One'});
  chrome.tabs.query=async()=>[{id:7}];
  chrome.tabs.sendMessage = (tabId, msg, cb) => {
    const res = {token:'web-two',origin:'https://quizfast.nntz.tech'};
    if (cb) cb(res);
    return Promise.resolve(res);
  };
  fetchRouter=async()=>({status:200,json:async()=>({access_token:extensionToken('two'),username:'Two'})});
  await send({type:'AUTO_CONNECT'});
  assert.equal((await send({type:'TARGET_GET'})).setId,'');
  await send({type:'SET_TARGET',setId:'two',setTitle:'Two'});
  fetchRouter=async()=>({status:200,json:async()=>({access_token:extensionToken('one'),username:'One'})});
  await send({type:'AUTO_CONNECT'});
  assert.equal((await send({type:'TARGET_GET'})).setId,'one');
});

test('explicit empty target saves to default rather than stale selection', async () => {
  resetChromeSources();seed({qfToken:'t',qfTargetSetId:'old'});
  fetchRouter=async()=>({status:200,json:async()=>({ok:true,setId:'default',cardId:'new',stats:{retained:1}})});
  const response=await send({type:'SAVE',payload:{mode:'word',term:'hello',meaningVi:'chào',setId:''}});
  assert.equal(JSON.parse(fetchCalls[0].opts.body).set_id,undefined);
  assert.equal(response.setId,'default');assert.equal(response.stats.retained,1);
});

test('TDD: SYNC_QUIZFAST_ACCOUNT không còn token web thì xóa token detected cũ', async () => {
  resetChromeSources();
  seed({ qfDetectedWebToken: 'old-token', qfDetectedWebUser: { username: 'old' }, qfDetectedOrigin: 'https://quizfast.nntz.tech' });
  const res = await send({ type: 'SYNC_QUIZFAST_ACCOUNT', token: null, user: null, origin: 'https://quizfast.nntz.tech' }, { id: chrome.runtime.id, frameId: 0, url: 'https://quizfast.nntz.tech/home' });
  assert.equal(res.ok, true);
  assert.equal(store.has('qfDetectedWebToken'), false, 'logout trên web phải xóa token detected trong extension');
  assert.equal(store.has('qfDetectedWebUser'), false);
});

test('own content script can list library and choose a target without gaining logout privileges', async () => {
  resetChromeSources();
  seed({ qfToken: 'content-account', qfApiBase: 'https://quizfast.nntz.tech' });
  const sender = { id: chrome.runtime.id, frameId: 0, tab: { id: 9, url: 'https://example.com/' }, url: 'https://example.com/article' };
  fetchRouter = async () => ({ status: 200, json: async () => ({ ok: true, sets: [], folders: [] }) });
  assert.equal((await send({ type: 'SETS_LIST' }, sender)).ok, true);
  assert.equal((await send({ type: 'SET_TARGET', setId: 'reading', setTitle: 'Reading' }, sender)).ok, true);
  assert.equal((await send({ type: 'TARGET_GET' }, sender)).setId, 'reading');
  assert.equal((await send({ type: 'LOGOUT' }, sender)).ok, false);
  assert.equal(store.get('qfToken'), 'content-account');
});

test('missing or foreign extension identity cannot send lookup or library messages', async () => {
  resetChromeSources();
  for (const sender of [{}, { id: 'another-extension', url: 'https://example.com/' }]) {
    assert.equal((await send({ type: 'LOOKUP', text: 'apple' }, sender)).ok, false);
    assert.equal((await send({ type: 'SETS_LIST' }, sender)).ok, false);
  }
  assert.equal(fetchCalls.length, 0);
});

test('B60: Privileged actions reject untrusted sender from content script/external tab', async () => {
  resetChromeSources();
  const untrustedSender = { tab: { id: 99, url: 'https://untrusted-site.com' }, url: 'https://untrusted-site.com/page' };
  const resLogout = await send({ type: 'LOGOUT' }, untrustedSender);
  assert.equal(resLogout.ok, false);
  assert.equal(resLogout.error, 'Unauthorized sender');

  const resSets = await send({ type: 'SETS_LIST' }, untrustedSender);
  assert.equal(resSets.ok, false);
  assert.equal(resSets.error, 'Unauthorized sender');

  const resAuto = await send({ type: 'AUTO_CONNECT' }, untrustedSender);
  assert.equal(resAuto.ok, false);
  assert.equal(resAuto.error, 'Unauthorized sender');
});

test('B60: SYNC_QUIZFAST_ACCOUNT rejects iframe sender or untrusted origin', async () => {
  resetChromeSources();
  // FrameId khác 0 (iframe)
  const iframeSender = { id: chrome.runtime.id, frameId: 1, tab: { id: 1, url: 'https://quizfast.nntz.tech/embed' }, url: 'https://quizfast.nntz.tech/embed' };
  const resIframe = await send({ type: 'SYNC_QUIZFAST_ACCOUNT', token: 'jwt-123', origin: 'https://quizfast.nntz.tech' }, iframeSender);
  assert.equal(resIframe.ok, false);
  assert.equal(resIframe.error, 'Top frame required');

  // Origin không phải quizfast.nntz.tech
  const evilSender = { id: chrome.runtime.id, frameId: 0, tab: { id: 2, url: 'https://phishing.evil.com/' }, url: 'https://phishing.evil.com/' };
  const resEvil = await send({ type: 'SYNC_QUIZFAST_ACCOUNT', token: 'jwt-123', origin: 'https://phishing.evil.com' }, evilSender);
  assert.equal(resEvil.ok, false);
  assert.equal(resEvil.error, 'Untrusted sender origin');
});

test('B11: SYNC_QUIZFAST_ACCOUNT with token does not persist full web token to storage.local', async () => {
  resetChromeSources();
  store.clear();
  const validSender = { id: chrome.runtime.id, frameId: 0, tab: { id: 3, url: 'https://quizfast.nntz.tech/' }, url: 'https://quizfast.nntz.tech/' };
  const res = await send({ type: 'SYNC_QUIZFAST_ACCOUNT', token: 'live-web-token', user: { username: 'testuser' }, origin: 'https://quizfast.nntz.tech' }, validSender);
  assert.equal(res.ok, true);
  // Tuyệt đối không lưu vào storage.local dưới dạng qfDetectedWebToken
  assert.equal(store.has('qfDetectedWebToken'), false, 'Không bao giờ persist qfDetectedWebToken vào storage.local');
});

test('TARGET_GET defaults to Từ lưu nhanh and SET_TARGET tracks top 3 recentIds per account', async () => {
  resetChromeSources();
  store.clear();
  const initial = await send({ type: 'TARGET_GET' });
  assert.equal(initial.setTitle, 'Từ lưu nhanh');
  assert.deepEqual(initial.recentIds, []);

  seed({ qfToken: 'acc-recent', qfApiBase: 'https://quizfast.nntz.tech' });
  await send({ type: 'SET_TARGET', setId: 's1', setTitle: 'Buổi 1', folderName: 'Ielts' });
  await send({ type: 'SET_TARGET', setId: 's2', setTitle: 'Buổi 2', folderName: 'Ielts' });
  await send({ type: 'SET_TARGET', setId: 's3', setTitle: 'Buổi 3', folderName: 'Ielts' });
  await send({ type: 'SET_TARGET', setId: 's4', setTitle: 'Buổi 4', folderName: 'Ielts' });
  const target = await send({ type: 'TARGET_GET' });
  assert.equal(target.setId, 's4');
  assert.equal(target.folderName, 'Ielts');
  assert.deepEqual(target.recentIds, ['s4', 's3', 's2']);

  await send({ type: 'LOGOUT' });
  assert.equal(store.has('qfRecentTargets'), false);
});

test('SET_TARGET still responds ok=true when recent target storage write rejects', async () => {
  resetChromeSources();
  store.clear();
  seed({ qfToken: 'acc-recent-err', qfApiBase: 'https://quizfast.nntz.tech' });
  const origSet = globalThis.chrome.storage.local.set;
  globalThis.chrome.storage.local.set = async (obj) => {
    if (obj && 'qfRecentTargets' in obj) throw new Error('quota exceeded');
    return origSet(obj);
  };
  try {
    const res = await send({ type: 'SET_TARGET', setId: 's99', setTitle: 'Set 99', folderName: 'Core' });
    assert.equal(res.ok, true);
    const target = await send({ type: 'TARGET_GET' });
    assert.equal(target.setId, 's99');
  } finally {
    globalThis.chrome.storage.local.set = origSet;
  }
});