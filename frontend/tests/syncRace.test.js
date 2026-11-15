import { test } from 'node:test';
import assert from 'node:assert/strict';

// Stub API trình duyệt mà auth.js gọi (localStorage) trước khi import module.
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
storage.set('quizfast_token_v1', 'test-token');
storage.set('quizfast_user_v1', JSON.stringify({ id: 'test-user', username: 'testuser' }));

// Fetch mock có kiểm soát: mỗi request giữ promise cho tới khi test resolve tay.
const fetchCalls = [];
const pendingFetches = [];
globalThis.fetch = (url, opts = {}) => {
  const call = {
    url,
    method: opts.method || 'GET',
    body: opts.body ? JSON.parse(opts.body) : null,
  };
  fetchCalls.push(call);
  return new Promise((resolve) => {
    pendingFetches.push({
      resolve: (data, ok = true) =>
        resolve({ ok, status: ok ? 200 : 500, json: async () => data }),
    });
  });
};

const auth = await import('../src/services/auth.js');
const storageModule = await import('../src/services/storage.js');

const posts = () => fetchCalls.filter((c) => c.method === 'POST');

test('sync thứ 2 gửi khi sync thứ 1 còn in-flight phải tính deleted ids tại thời điểm gửi', async () => {
  // Legacy global key leftover from previous session must be ignored
  storage.set('quizlet_deleted_set_ids_v1', JSON.stringify(['foreign-legacy-set']));

  // Snapshot server hiện có: chỉ set A (chưa có B)
  const p0 = auth.fetchUserData();
  pendingFetches.shift().resolve({ sets: [{ id: 'A' }], folders: [] });
  await p0;

  // sync1: tạo set B — request giữ nguyên trạng thái in-flight
  const p1 = auth.syncUserData([{ id: 'A' }, { id: 'B' }], [], { immediate: true });
  assert.equal(posts().length, 1);
  assert.deepEqual(posts()[0].body.deleted_set_ids, []);

  // Người dùng xóa B ngay khi sync1 chưa về qua real storage interface -> payload bị xếp hàng (debounce)
  storageModule.addDeletedSetId('B', 'test-user');
  auth.syncUserData([{ id: 'A' }], []);
  assert.equal(posts().length, 1, 'chưa được gửi khi sync1 còn in-flight');

  // sync1 thành công → lastSyncedSetIds = {A, B} → finally re-send payload đã xếp hàng
  pendingFetches.shift().resolve({ ok: true });
  await p1;

  assert.equal(posts().length, 2, 'payload xếp hàng phải được re-send');
  assert.deepEqual(
    posts()[1].body.deleted_set_ids,
    ['B'],
    'deleted_set_ids phải tính tại thời điểm gửi so với snapshot đã commit, không chứa legacy global',
  );

  pendingFetches.shift().resolve({ ok: true });
  await auth.flushSyncUserData();
  await new Promise((r) => setTimeout(r, 0));
});
