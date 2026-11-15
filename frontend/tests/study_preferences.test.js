import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
};
const events = [];
globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options.detail; } };
globalThis.window = { dispatchEvent: event => events.push(event), addEventListener() {} };
const { getDailyNewLimit, loadStudyPreferences, saveStudyPreferences } = await import('../src/services/studyPreferences.js');
const owner = id => {
  store.set('quizfast_user_v1', JSON.stringify(id === 'guest' ? null : { id }));
  store.set('quizfast_token_v1', id === 'guest' ? '' : `token-${id}`);
};
const response = dailyNewLimit => ({ ok: true, json: async () => ({ dailyNewLimit }) });
test.beforeEach(() => { store.clear(); events.length = 0; owner('a'); });

test('default, corrupt cache and owner isolation', () => {
  assert.equal(getDailyNewLimit(), 20);
  for (const value of ['', 'null', '-1', '201', '1.5', 'oops']) {
    store.set('quizfast_daily_new_limit__a', value);
    assert.equal(getDailyNewLimit(), 20);
  }
  store.set('quizfast_daily_new_limit__a', '0');
  assert.equal(getDailyNewLimit(), 0);
  owner('b');
  assert.equal(getDailyNewLimit(), 20);
});

test('authenticated load caches and notifies with owner', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/study/preferences');
    assert.equal(options.headers.Authorization, 'Bearer token-a');
    return response(35);
  };
  assert.deepEqual(await loadStudyPreferences('a'), { dailyNewLimit: 35 });
  assert.equal(getDailyNewLimit(), 35);
  assert.deepEqual(events[0].detail, { userId: 'a', dailyNewLimit: 35 });
  assert.equal(events[0].type, 'study:preferences');
});

test('offline and invalid loads preserve cached limit', async () => {
  store.set('quizfast_daily_new_limit__a', '42');
  for (const fetcher of [async () => { throw Error('offline'); }, async () => ({ ok: false }), async () => response(201)]) {
    globalThis.fetch = fetcher;
    assert.deepEqual(await loadStudyPreferences('a'), { dailyNewLimit: 42 });
  }
  assert.equal(events.length, 0);
});

test('late load after owner switch cannot update cache or emit', async () => {
  let resolve;
  globalThis.fetch = () => new Promise(r => { resolve = r; });
  const pending = loadStudyPreferences('a');
  owner('b');
  resolve(response(55));
  await pending;
  assert.equal(getDailyNewLimit('a'), 20);
  assert.equal(getDailyNewLimit('b'), 20);
  assert.equal(events.length, 0);
});

test('PUT caches only confirmed success; HTTP/network failures throw', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'PUT');
    assert.equal(options.headers.Authorization, 'Bearer token-a');
    assert.deepEqual(JSON.parse(options.body), { dailyNewLimit: 200 });
    assert.equal(getDailyNewLimit(), 20);
    return response(200);
  };
  assert.deepEqual(await saveStudyPreferences(200, 'a'), { dailyNewLimit: 200 });
  for (const fetcher of [async () => ({ ok: false }), async () => { throw Error('offline'); }, async () => response('30')]) {
    globalThis.fetch = fetcher;
    await assert.rejects(saveStudyPreferences(30, 'a'));
    assert.equal(getDailyNewLimit(), 200);
  }
  assert.equal(events.length, 1);
});

test('guest save local; strict validation never fetches', async () => {
  owner('guest');
  globalThis.fetch = async () => { assert.fail('unexpected fetch'); };
  assert.deepEqual(await saveStudyPreferences(0, 'guest'), { dailyNewLimit: 0 });
  assert.deepEqual(await loadStudyPreferences('guest'), { dailyNewLimit: 0 });
  for (const limit of [-1, 201, 1.5, NaN, Infinity, '', '20', null, true]) {
    await assert.rejects(saveStudyPreferences(limit, 'guest'));
  }
  assert.equal(getDailyNewLimit('a'), 20);
});

test('mismatched identity and late saves reject without cache updates', async () => {
  globalThis.fetch = async () => { assert.fail('unexpected fetch'); };
  await assert.rejects(saveStudyPreferences(30, 'b'));
  await loadStudyPreferences('b');
  let resolve;
  globalThis.fetch = () => new Promise(r => { resolve = r; });
  const pending = saveStudyPreferences(30, 'a');
  owner('b');
  resolve(response(30));
  await assert.rejects(pending);
  assert.equal(getDailyNewLimit('a'), 20);
  assert.equal(events.length, 0);
});

test('older GET cannot overwrite a newly saved preference', async () => {
  let resolve;
  globalThis.fetch = (url, options) => options.method === 'PUT'
    ? Promise.resolve(response(70))
    : new Promise(r => { resolve = r; });
  const pending = loadStudyPreferences('a');
  await saveStudyPreferences(70, 'a');
  resolve(response(20));
  assert.deepEqual(await pending, { dailyNewLimit: 70 });
  assert.equal(getDailyNewLimit(), 70);
  assert.equal(events.length, 1);
});
