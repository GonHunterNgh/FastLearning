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
  },
  runtime: {
    onMessage: { addListener: (fn) => { listeners.message = fn; } },
    onInstalled: { addListener() {} },
    onStartup: { addListener() {} },
  },
  contextMenus: { removeAll(cb) { if (cb) cb(); }, create() {}, onClicked: { addListener() {} } },
  notifications: { create() {} },
  tabs: { query: async () => [] },
  scripting: { executeScript: async () => [] },
  cookies: { get: async () => null },
};

await import(bgPath);

function send(msg) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('sendResponse timeout')), 3000);
    listeners.message(msg, {}, (r) => { clearTimeout(t); resolve(r); });
  });
}

function seed(obj) {
  store.clear();
  for (const [k, v] of Object.entries(obj)) store.set(k, v);
}

function resetChromeSources() {
  chrome.tabs.query = async () => [];
  chrome.scripting.executeScript = async () => [];
  chrome.cookies.get = async () => null;
  fetchCalls.length = 0;
  fetchRouter = async () => ({ status: 404, json: async () => ({}) });
}

const CONTEXT_KEYS = ['qfTargetSetId', 'qfTargetSetTitle', 'qfApiBase', 'qfDetectedOrigin'];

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
  chrome.scripting.executeScript = async () => [{ result: { token: 'fresh', user: { username: 'freshuser' }, origin: 'https://quizfast.nntz.tech' } }];
  fetchRouter = async (url, opts) => {
    if (url.endsWith('/api/extension/pair/quick-token')) {
      if (opts.headers.Authorization === 'Bearer fresh') return { status: 200, json: async () => ({ access_token: 'ext-tok', username: 'freshuser' }) };
      return { status: 401, json: async () => ({}) };
    }
    return { status: 404, json: async () => ({}) };
  };
  const res = await send({ type: 'AUTO_CONNECT' });
  assert.equal(res.ok, true, 'token live trong tab phải thắng token cache đã cũ');
  const quickCalls = fetchCalls.filter((c) => c.url.endsWith('/api/extension/pair/quick-token'));
  assert.equal(quickCalls[0].opts.headers.Authorization, 'Bearer fresh', 'phải thử token live TRƯỚC token cache');
  assert.equal(store.get('qfToken'), 'ext-tok');
});

test('TDD: AUTO_CONNECT token đầu 401 thì thử nguồn tiếp theo (tab -> cookie -> cache)', async () => {
  resetChromeSources();
  seed({ qfDetectedWebToken: 'stale', qfDetectedOrigin: 'https://quizfast.nntz.tech' });
  chrome.tabs.query = async () => [{ id: 7 }];
  chrome.scripting.executeScript = async () => [{ result: { token: 'bad-tab-token', user: null, origin: 'https://quizfast.nntz.tech' } }];
  chrome.cookies.get = async () => ({ value: 'good-cookie-token' });
  fetchRouter = async (url, opts) => {
    if (url.endsWith('/api/extension/pair/quick-token')) {
      if (opts.headers.Authorization === 'Bearer good-cookie-token') return { status: 200, json: async () => ({ access_token: 'ext-2', username: 'cookieuser' }) };
      return { status: 401, json: async () => ({}) };
    }
    return { status: 404, json: async () => ({}) };
  };
  const res = await send({ type: 'AUTO_CONNECT' });
  assert.equal(res.ok, true, '401 ở token tab không được dừng cả chuỗi — phải thử tiếp cookie');
  assert.equal(res.username, 'cookieuser');
  assert.equal(store.get('qfToken'), 'ext-2');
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
  seed({qfToken:'account-one',qfApiBase:'https://quizfast.nntz.tech'});
  await send({type:'SET_TARGET',setId:'one',setTitle:'One'});
  chrome.tabs.query=async()=>[{id:7}];
  chrome.scripting.executeScript=async()=>[{result:{token:'web-two',origin:'https://quizfast.nntz.tech'}}];
  fetchRouter=async()=>({status:200,json:async()=>({access_token:'account-two',username:'Two'})});
  await send({type:'AUTO_CONNECT'});
  assert.equal((await send({type:'TARGET_GET'})).setId,'');
  await send({type:'SET_TARGET',setId:'two',setTitle:'Two'});
  fetchRouter=async()=>({status:200,json:async()=>({access_token:'account-one',username:'One'})});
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
  const res = await send({ type: 'SYNC_QUIZFAST_ACCOUNT', token: null, user: null, origin: 'https://quizfast.nntz.tech' });
  assert.equal(res.ok, true);
  assert.equal(store.has('qfDetectedWebToken'), false, 'logout trên web phải xóa token detected trong extension');
  assert.equal(store.has('qfDetectedWebUser'), false);
});