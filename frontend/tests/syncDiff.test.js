import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, buildSyncDelta, snapshotFromCloudData, mergeCloudChanges } from '../src/services/syncDiff.js';

// ---- Task 7: delta sync (canonicalJson / snapshot / buildSyncDelta) ----

const setA = { id: 'set-a', title: 'Bộ A', description: '', cards: [{ id: 'c1', term: 'hello' }] };
const setB = { id: 'set-b', title: 'Bộ B', description: '', cards: [{ id: 'c2', term: 'world' }] };

test('TDD: canonicalJson bất biến thứ tự key nhưng giữ thứ tự mảng', () => {
  const a = { z: 1, a: { y: 2, b: 3 } };
  const b = { a: { b: 3, y: 2 }, z: 1 };
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
});

test('TDD: snapshot từ server KHỚP snapshot local dù khác thứ tự key', () => {
  const cloud = { sets: [{ cards: [{ term: 'hello', id: 'c1' }], title: 'Bộ A', description: '', id: 'set-a' }], folders: [] };
  const fromCloud = snapshotFromCloudData(cloud);
  const delta = buildSyncDelta(fromCloud, [setA], []);
  assert.equal(delta.changed, false, 'State giống nhau thì không có gì dirty');
});

test('TDD: 1 set đổi -> chỉ set đó trong delta; set giữ nguyên không gửi', () => {
  const snap0 = snapshotFromCloudData({ sets: [setA, setB], folders: [] });
  const changedA = { ...setA, title: 'Bộ A v2' };
  const delta = buildSyncDelta(snap0, [changedA, setB], []);
  assert.equal(delta.changed, true);
  assert.deepEqual(delta.sets.map((s) => s.id), ['set-a']);
  assert.deepEqual(delta.deleted_set_ids, []);
});

test('TDD: xóa set -> nằm trong deleted_set_ids, không gửi lại nội dung', () => {
  const snap0 = snapshotFromCloudData({ sets: [setA, setB], folders: [] });
  const delta = buildSyncDelta(snap0, [setA], [], { deleted_set_ids: ['set-b'] });
  assert.equal(delta.changed, true);
  assert.deepEqual(delta.deleted_set_ids, ['set-b']);
  assert.deepEqual(delta.sets, []);
});

test('TDD: snapshot rỗng (chưa đồng bộ lần nào) -> gửi hết, KHÔNG xóa gì', () => {
  const delta = buildSyncDelta(snapshotFromCloudData(null), [setA, setB], []);
  assert.equal(delta.changed, true);
  assert.deepEqual(delta.sets.map((s) => s.id).sort(), ['set-a', 'set-b']);
  assert.deepEqual(delta.deleted_set_ids, []);
  assert.deepEqual(delta.deleted_folder_ids, []);
});

test('TDD: folder dirty/deleted cũng được detect', () => {
  const fold1 = { id: 'fold-1', name: 'A', color: '#4255ff', setIds: ['set-a'] };
  const snap0 = snapshotFromCloudData({ sets: [], folders: [fold1] });
  const delta = buildSyncDelta(snap0, [], [], { deleted_folder_ids: ['fold-1'] });
  assert.equal(delta.changed, true);
  assert.deepEqual(delta.deleted_folder_ids, ['fold-1']);
});

// ---- B17: Explicit tombstones, baseline retention, and deletion protection ----

test('B17: empty/unhydrated local sends no deletes when no tombstones provided', () => {
  const snap0 = snapshotFromCloudData({ sets: [setA, setB], folders: [] });
  const delta = buildSyncDelta(snap0, [], []);
  assert.equal(delta.changed, false, 'Unhydrated local must not trigger sync');
  assert.deepEqual(delta.deleted_set_ids, [], 'Unhydrated local must not delete cloud sets');
  assert.ok(delta.snapshot.sets['set-a'], 'Snapshot baseline for set-a must be retained');
  assert.ok(delta.snapshot.sets['set-b'], 'Snapshot baseline for set-b must be retained');
});

test('B17: missing subset retained in snapshot baseline when not explicitly deleted', () => {
  const snap0 = snapshotFromCloudData({ sets: [setA, setB], folders: [] });
  const delta = buildSyncDelta(snap0, [setA], []);
  assert.equal(delta.changed, false, 'Partial subset with no changes to setA must not emit dirty');
  assert.deepEqual(delta.deleted_set_ids, [], 'Missing setB must NOT be marked deleted');
  assert.ok(delta.snapshot.sets['set-b'], 'Omitted setB without deletion intent must retain snapshot baseline');
});

test('B17: restored local IDs win over lingering tombstones (folder and set undo)', () => {
  const snap0 = snapshotFromCloudData({
    sets: [setA],
    folders: [{ id: 'fold-1', name: 'F1', color: '#fff', setIds: ['set-a'] }],
  });
  const delta = buildSyncDelta(
    snap0,
    [setA],
    [{ id: 'fold-1', name: 'F1', color: '#fff', setIds: ['set-a'] }],
    {
      deleted_set_ids: ['set-a'],
      deleted_folder_ids: ['fold-1'],
    }
  );
  assert.deepEqual(delta.deleted_set_ids, [], 'Restored local set wins over tombstone');
  assert.deepEqual(delta.deleted_folder_ids, [], 'Restored local folder wins over tombstone');
  assert.equal(delta.changed, false);
});

test('B17: no simultaneous upsert and delete for the same ID', () => {
  const snap0 = snapshotFromCloudData({ sets: [setA], folders: [] });
  const modifiedA = { ...setA, title: 'A modified' };
  const delta = buildSyncDelta(snap0, [modifiedA], [], { deleted_set_ids: ['set-a'] });
  assert.ok(delta.sets.some((s) => s.id === 'set-a'), 'Modified set must be in sets');
  assert.ok(!delta.deleted_set_ids.includes('set-a'), 'Must not be in deleted_set_ids');
});

test('B17: explicit single and all deletes work when tombstones provided', () => {
  const snap0 = snapshotFromCloudData({ sets: [setA, setB], folders: [] });
  const deltaSingle = buildSyncDelta(snap0, [setA], [], { deleted_set_ids: ['set-b'] });
  assert.equal(deltaSingle.changed, true);
  assert.deepEqual(deltaSingle.deleted_set_ids, ['set-b']);
  assert.equal(deltaSingle.snapshot.sets['set-b'], undefined);

  const deltaAll = buildSyncDelta(snap0, [], [], { deleted_set_ids: ['set-a', 'set-b'] });
  assert.equal(deltaAll.changed, true);
  assert.deepEqual(deltaAll.deleted_set_ids.sort(), ['set-a', 'set-b']);
  assert.deepEqual(Object.keys(deltaAll.snapshot.sets), []);
});

test('explicit restoredSetIds forces unchanged set into delta and survives mergeCloudChanges', () => {
  const snap0 = snapshotFromCloudData({ sets: [setA], folders: [] });
  const delta = buildSyncDelta(snap0, [setA], [], { restoredSetIds: ['set-a'] });
  assert.equal(delta.changed, true);
  assert.deepEqual(delta.sets.map((s) => s.id), ['set-a']);

  const merged = mergeCloudChanges(
    snap0,
    { sets: [setA], folders: [] },
    { sets: [], folders: [] },
    { restoredSetIds: ['set-a'] }
  );
  assert.deepEqual(merged.sets.map((s) => s.id), ['set-a']);
});
