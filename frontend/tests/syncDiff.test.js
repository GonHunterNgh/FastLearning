import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDeletedIds } from '../src/services/syncDiff.js';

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
