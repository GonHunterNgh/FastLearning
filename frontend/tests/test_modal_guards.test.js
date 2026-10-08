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

test('modal CSS guards: overlay có overflow-y auto và margin auto trên dialog chống clip top', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const p = (rel) => {
    const stripped = rel.replace(/^frontend\//, '');
    if (fs.existsSync(path.resolve(stripped))) return path.resolve(stripped);
    if (fs.existsSync(path.resolve('frontend', stripped))) return path.resolve('frontend', stripped);
    return path.resolve(rel);
  };
  const css = fs.readFileSync(p('frontend/src/index.css'), 'utf8');
  assert.match(css, /\.modal-overlay\s*\{[^}]*overflow-y:\s*auto/s, '.modal-overlay phải có overflow-y: auto');
  assert.match(css, /\.modal-dialog\s*\{[^}]*margin:\s*auto/s, '.modal-dialog phải có margin: auto');
  assert.match(css, /\.folder-modal-dialog\s*\{[^}]*max-height:\s*min\(84vh,\s*calc\(100vh\s*-\s*48px\)\)/s, '.folder-modal-dialog phải có max-height an toàn');
  assert.match(css, /\.folder-modal-dialog\s*\{[^}]*margin:\s*auto/s, '.folder-modal-dialog phải có margin: auto');
  assert.match(css, /\.folder-modal-dialog\s+\.modal-header\s*\{[^}]*flex-shrink:\s*0\s*!important/s, '.folder-modal-dialog .modal-header phải có flex-shrink: 0 !important');
  assert.match(css, /\.folder-modal-footer\s*\{[^}]*flex-shrink:\s*0\s*!important/s, '.folder-modal-footer phải có flex-shrink: 0 !important');
});

test('FolderModal.jsx cấu trúc semantic và header chuẩn', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const p = (rel) => {
    const stripped = rel.replace(/^frontend\//, '');
    if (fs.existsSync(path.resolve(stripped))) return path.resolve(stripped);
    if (fs.existsSync(path.resolve('frontend', stripped))) return path.resolve('frontend', stripped);
    return path.resolve(rel);
  };
  const jsx = fs.readFileSync(p('frontend/src/components/FolderModal.jsx'), 'utf8');
  assert.match(jsx, /className="[^"]*modal-header[^"]*"/, 'phải có className modal-header');
  assert.match(jsx, /role="dialog"/, 'phải có role="dialog"');
  assert.match(jsx, /aria-modal="true"/, 'phải có aria-modal="true"');
});

