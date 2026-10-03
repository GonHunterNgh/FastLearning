import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
store.set('quizfast_token_v1', 'test-token');

const fetchCalls = [];
globalThis.fetch = async (url, options = {}) => {
  fetchCalls.push({ url, options });
  return { ok: true, status: 200, json: async () => ({ success: true }) };
};

const { syncUserData, fetchUserData } = await import('../src/services/auth.js');

const setA = {
  id: 'set-a',
  title: 'Bộ A',
  description: '',
  createdAt: '2026-10-02T00:00:00.000Z',
  cards: [{ id: 'c1', term: 'hello', definition: 'xin chào' }],
};
const setB = {
  id: 'set-b',
  title: 'Bộ B',
  description: '',
  createdAt: '2026-10-02T00:00:00.000Z',
  cards: [{ id: 'c2', term: 'world', definition: 'thế giới' }],
};
const changedA = { ...setA, cards: [...setA.cards, { id: 'c3', term: 'hi', definition: 'chào' }] };

test('TDD: lần sync đầu gửi toàn bộ set qua /api/sync/delta, không xóa gì', async () => {
  await syncUserData([setA, setB], [], { immediate: true });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/sync/delta');
  const body = JSON.parse(fetchCalls[0].options.body);
  assert.deepEqual(body.sets.map((s) => s.id).sort(), ['set-a', 'set-b']);
  assert.deepEqual(body.deleted_set_ids, []);
  assert.ok(fetchCalls[0].options.headers.Authorization === 'Bearer test-token');
});

test('TDD: state không đổi -> KHÔNG gửi request thêm', async () => {
  await syncUserData([setA, setB], [], { immediate: true });
  assert.equal(fetchCalls.length, 1, 'Không được gửi payload thừa');
});

test('TDD: chỉ 1 set đổi -> payload chứa đúng set đó', async () => {
  await syncUserData([changedA, setB], [], { immediate: true });
  assert.equal(fetchCalls.length, 2);
  const body = JSON.parse(fetchCalls[1].options.body);
  assert.deepEqual(body.sets.map((s) => s.id), ['set-a']);
  assert.deepEqual(body.deleted_set_ids, []);
});

test('TDD: xóa 1 set -> payload mang deleted_set_ids, không gửi lại nội dung', async () => {
  await syncUserData([changedA], [], { immediate: true });
  assert.equal(fetchCalls.length, 3);
  const body = JSON.parse(fetchCalls[2].options.body);
  assert.deepEqual(body.deleted_set_ids, ['set-b']);
  assert.deepEqual(body.sets, []);
});

test('TDD: fetchUserData nạp snapshot -> sync kế tiếp với cùng data không gửi gì', async () => {
  globalThis.fetch = async (url, options = {}) => {
    fetchCalls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({ sets: [changedA], folders: [] }),
    };
  };
  const data = await fetchUserData();
  assert.deepEqual(data.sets.map((s) => s.id), ['set-a']);

  const before = fetchCalls.filter((c) => c.url === '/api/sync/delta').length;
  await syncUserData([changedA], [], { immediate: true });
  const after = fetchCalls.filter((c) => c.url === '/api/sync/delta').length;
  assert.equal(after, before, 'Snapshot đã khớp state thì không delta nào phát sinh');
});
