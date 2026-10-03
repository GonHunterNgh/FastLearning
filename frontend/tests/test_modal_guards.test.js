import { test } from 'node:test';
import assert from 'node:assert/strict';

// Stub tối thiểu để module-level guard chạy được trong Node (không có DOM thật).
const keydownListeners = [];
globalThis.window = {
  addEventListener(type, fn) {
    if (type === 'keydown') keydownListeners.push(fn);
  },
  removeEventListener(type, fn) {
    const i = keydownListeners.indexOf(fn);
    if (i >= 0) keydownListeners.splice(i, 1);
  },
};
globalThis.document = { body: { style: {} } };

const { pushGuard, popGuard, acquireScrollLock, releaseScrollLock } =
  await import('../src/hooks/useModalGuards.js');

function pressEscape() {
  keydownListeners.forEach((fn) => fn({ key: 'Escape' }));
}

test('Esc chỉ đóng guard trên cùng của stack (modal nest)', () => {
  const closed = [];
  const bottom = () => closed.push('bottom');
  const top = () => closed.push('top');
  const bottomGuard = { onClose: bottom };
  const topGuard = { onClose: top };
  pushGuard(bottomGuard);
  pushGuard(topGuard);
  assert.equal(keydownListeners.length, 1, 'gắn đúng 1 listener keydown cho toàn bộ stack');
  pressEscape();
  assert.deepEqual(closed, ['top'], 'chỉ guard trên cùng nhận Esc');
  popGuard(topGuard);
  pressEscape();
  assert.deepEqual(closed, ['top', 'bottom'], 'gỡ guard trên cùng thì guard dưới mới nhận Esc');
  popGuard(bottomGuard);
  assert.equal(keydownListeners.length, 0, 'gỡ hết guard phải gỡ listener keydown');
});

test('scroll-lock đếm refcount — mở 2 modal nest chỉ lock 1 lần', () => {
  acquireScrollLock();
  acquireScrollLock();
  assert.equal(globalThis.document.body.style.overflow, 'hidden');
  releaseScrollLock();
  assert.equal(globalThis.document.body.style.overflow, 'hidden', 'còn 1 modal mở thì chưa unlock nền');
  releaseScrollLock();
  assert.equal(globalThis.document.body.style.overflow, '', 'đóng hết modal mới unlock nền');
});

test('releaseScrollLock thừa không làm count âm', () => {
  releaseScrollLock();
  assert.equal(globalThis.document.body.style.overflow, '');
  releaseScrollLock();
  assert.equal(globalThis.document.body.style.overflow, '');
});
