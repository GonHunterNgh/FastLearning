import test from 'node:test';
import assert from 'node:assert/strict';
import { lemmaCandidates } from '../../extension/src/lemmatize.js';
const data = {};
let handler;
let requests = [];
let route;
globalThis.chrome = {
  runtime: { onMessage: { addListener(fn) { handler = fn; } } },
  storage: { local: {
    async get(keys) { return Object.fromEntries([].concat(keys).map(k => [k, data[k]])); },
    async set(obj) { Object.assign(data, obj); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  } },
  contextMenus: { removeAll(cb) { cb(); }, create() {} },
};
globalThis.fetch = async (url, opts) => { requests.push(url); return route(url, opts); };
await import('../../extension/src/background.js');
function send(text) { return new Promise(resolve => handler({ type: 'LOOKUP', text }, {}, resolve)); }
function reset() { requests = []; delete data.qfWordCache; }
const response = (status, body) => ({ status, json: async () => body });

test('single letters have dictionary candidates', () => {
  assert.deepEqual(lemmaCandidates('I'), ['i']);
  assert.deepEqual(lemmaCandidates('a'), ['a']);
});
test('dictionary outage falls back to translated word, not false not-found', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(403, {}) : response(200, { responseStatus: 200, responseData: { translatedText: 'xin chào' } });
  const res = await send('hello');
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'word');
  assert.equal(res.meaningVi, 'xin chào');
  assert.equal(res.ipa, '');
  assert.equal(res.dictionaryUnavailable, true);
});
test('provider outage and translation quota returns actionable error', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(500, {}) : response(200, { responseStatus: 429, responseData: { translatedText: 'QUOTA EXCEEDED' } });
  const res = await send('hello');
  assert.equal(res.ok, false);
  assert.ok(res.errorCode);
  assert.doesNotMatch(res.error, /Từ điển chưa có/);
});
test('surrounding punctuation normalizes before dictionary request and cache', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(200, [{ meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A greeting' }] }] }]) : response(200, { responseStatus: 200, responseData: { translatedText: 'xin chào' } });
  const res = await send(' “hello,” ');
  assert.equal(res.ok, true);
  assert.ok(requests[0].endsWith('/hello'));
  const count = requests.length;
  const cached = await send('hello');
  assert.equal(cached.fromCache, true);
  assert.equal(requests.length, count);
});
test('expired degraded cache retries dictionary', async () => {
  reset();
  data.qfWordCache = { 'w:hello': { ok: true, mode: 'word', meaningVi: 'old', expiresAt: Date.now() - 1 } };
  route = async url => url.includes('dictionaryapi') ? response(403, {}) : response(200, { responseStatus: 200, responseData: { translatedText: 'fresh' } });
  assert.equal((await send('hello')).meaningVi, 'fresh');
  assert.ok(requests.length > 0);
});
