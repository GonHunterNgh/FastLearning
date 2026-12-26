import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCssWithImports } from './helpers/readSource.js';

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
  const srcPath = (rel) => {
    const clean = rel.replace(/^frontend\//, '');
    const fromRoot = path.resolve('frontend', clean);
    return fs.existsSync(fromRoot) ? fromRoot : path.resolve(clean);
  };
  const css = readCssWithImports('src/index.css');
  assert.match(css, /\.modal-overlay\s*\{[^}]*overflow-y:\s*auto/s, '.modal-overlay phải có overflow-y: auto');
  assert.match(css, /\.modal-dialog\s*\{[^}]*margin:\s*auto/s, '.modal-dialog phải có margin: auto');
  assert.match(css, /\.modal-dialog\s*\{[^}]*max-height:\s*calc\(100vh\s*-\s*48px\)/s, '.modal-dialog phải có max-height an toàn');
});

test('LibraryHome.jsx cấu trúc semantic và quản lý thư mục chuẩn tại sidebar', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const srcPath = (rel) => {
    const clean = rel.replace(/^frontend\//, '');
    const fromRoot = path.resolve('frontend', clean);
    return fs.existsSync(fromRoot) ? fromRoot : path.resolve(clean);
  };
  const jsx = fs.readFileSync(srcPath('src/components/LibraryHome.jsx'), 'utf8');
  const sidebarJsx = fs.readFileSync(srcPath('src/components/catalog/WorkspaceSidebar.jsx'), 'utf8');
  assert.match(jsx, /lib-home/, 'phải có className lib-home');
  assert.match(sidebarJsx, /quizlet-sidebar/, 'phải có sidebar điều hướng thư mục');
  assert.match(sidebarJsx, /quizlet-sidebar-folder-name/, 'phải có tên thư mục trong sidebar');
  assert.match(sidebarJsx, /quizlet-sidebar-folder-actions/, 'phải có thao tác thư mục trực tiếp tại sidebar (Ảnh 5)');
});

test('SettingsModal.jsx có cơ chế dọn dẹp âm thanh (stopAudio) khi đóng modal hoặc đổi giọng thử', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const srcPath = (rel) => {
    const clean = rel.replace(/^frontend\//, '');
    const fromRoot = path.resolve('frontend', clean);
    return fs.existsSync(fromRoot) ? fromRoot : path.resolve(clean);
  };
  const jsx = fs.readFileSync(srcPath('src/components/SettingsModal.jsx'), 'utf8');
  assert.match(jsx, /import\s*\{[^}]*stopAudio[^}]*\}\s*from\s*['"]\.\.\/services\/api['"]/, 'SettingsModal phải import stopAudio từ services/api');
  assert.match(jsx, /stopAllTestingAudio\s*=\s*\(\)\s*=>/, 'SettingsModal phải có helper stopAllTestingAudio');
  assert.match(jsx, /previewAudioRef/, 'SettingsModal phải có ref quản lý audio nghe thử');
  assert.match(jsx, /stopAudio\(\)/, 'SettingsModal phải gọi stopAudio');
});

