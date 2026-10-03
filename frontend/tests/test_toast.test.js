import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toast, dismissToast, subscribeToToasts } from '../src/services/toast.js';

test('toast() thêm item và thông báo cho subscriber', () => {
  const seen = [];
  const unsubscribe = subscribeToToasts((items) => seen.push(items));
  const id = toast('Không phát được âm thanh.', { type: 'error' });
  assert.ok(typeof id === 'number');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].length, 1);
  assert.equal(seen[0][0].message, 'Không phát được âm thanh.');
  assert.equal(seen[0][0].type, 'error');
  unsubscribe();
  dismissToast(id);
});

test('cùng key không hiển thị 2 lần trong lúc đang hiển thị (chống spam)', () => {
  const first = toast('Lỗi đồng bộ', { key: 'sync' });
  const second = toast('Lỗi đồng bộ', { key: 'sync' });
  assert.ok(first !== null);
  assert.equal(second, null, 'key trùng khi còn hiển thị phải bị bỏ qua');
  dismissToast(first);
  const third = toast('Lỗi đồng bộ', { key: 'sync' });
  assert.ok(third !== null, 'sau khi dismiss thì key được dùng lại');
  dismissToast(third);
});

test('dismissToast() xoá item và gọi unsubscribe đúng', () => {
  let latest = null;
  const unsubscribe = subscribeToToasts((items) => { latest = items; });
  const id = toast('Hello');
  dismissToast(id);
  assert.equal(latest.length, 0);
  unsubscribe();
});

test('action được giữ nguyên trên item', () => {
  let clicked = false;
  const id = toast('Đồng bộ thất bại', {
    type: 'error',
    action: { label: 'Thử lại', onClick: () => { clicked = true; } },
  });
  let items = null;
  const unsubscribe = subscribeToToasts((items2) => { items = items2; });
  assert.equal(items[0].action.label, 'Thử lại');
  items[0].action.onClick();
  assert.equal(clicked, true);
  unsubscribe();
  dismissToast(id);
});
