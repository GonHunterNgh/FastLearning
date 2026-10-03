import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDeletedIds,
  canonicalJson,
  buildSyncDelta,
  snapshotFromCloudData,
} from '../src/services/syncDiff.js';

test('chưa từng sync (previousIds null/undefined) -> không bao giờ xóa gì', () => {
  assert.deepEqual(computeDeletedIds(null, [{ id: 'a' }]), []);
  assert.deepEqual(computeDeletedIds(undefined, []), []);
});

test('id bị gỡ khỏi danh sách -> được báo xóa tường minh', () => {
  const prev = new Set(['a', 'b', 'c']);
  assert.deepEqual(computeDeletedIds(prev, [{ id: 'a' }, { id: 'c' }]), ['b']);
});

test('thêm mới không sinh deleted id', () => {
  const prev = new Set(['a']);
  assert.deepEqual(computeDeletedIds(prev, [{ id: 'a' }, { id: 'b' }]), []);
});

test('phần tử null/thiếu id không crash', () => {
  const prev = new Set(['a']);
  assert.deepEqual(computeDeletedIds(prev, [null, { id: 'a' }, {}]), []);
});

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
  const delta = buildSyncDelta(snap0, [setA], []);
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
  const delta = buildSyncDelta(snap0, [], []);
  assert.equal(delta.changed, true);
  assert.deepEqual(delta.deleted_folder_ids, ['fold-1']);
});
