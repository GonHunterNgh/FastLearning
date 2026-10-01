import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLruCache } from '../src/services/lruCache.js';

test('giữ đúng maxSize, loại key cũ nhất', () => {
  const cache = createLruCache(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.equal(cache.size, 2);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);
});

test('get làm mới thứ tự LRU', () => {
  const cache = createLruCache(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');      // a vừa được dùng -> thành newest
  cache.set('c', 3);   // phải loại b, không phải a
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('c'), true);
});

test('set key trùng không đụng tới onEvict khi value y hệt', () => {
  const evicted = [];
  const cache = createLruCache(2, (v) => evicted.push(v));
  cache.set('a', 'same');
  cache.set('a', 'same');
  assert.deepEqual(evicted, []);
  assert.equal(cache.size, 1);
});

test('set key trùng với value khác thì chỉ revoke value cũ', () => {
  const evicted = [];
  const cache = createLruCache(2, (v) => evicted.push(v));
  cache.set('a', 'old-url');
  cache.set('a', 'new-url');
  assert.deepEqual(evicted, ['old-url']);
  assert.equal(cache.get('a'), 'new-url');
});

test('onEvict nhận đúng value bị loại khi vượt maxSize', () => {
  const evicted = [];
  const cache = createLruCache(1, (v) => evicted.push(v));
  cache.set('first', 'url-1');
  cache.set('second', 'url-2');
  assert.deepEqual(evicted, ['url-1']);
  assert.equal(cache.size, 1);
});

test('delete / clear hoạt động', () => {
  const cache = createLruCache(3);
  cache.set('a', 1);
  assert.equal(cache.delete('a'), true);
  assert.equal(cache.has('a'), false);
  cache.set('b', 2);
  cache.clear();
  assert.equal(cache.size, 0);
});
