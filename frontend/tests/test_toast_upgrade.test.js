import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Stub globals tối thiểu trước dynamic import (pattern pushNotification.test.js)
for (const [k, v] of Object.entries({
  window: {
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    addEventListener: () => {},
    removeEventListener: () => {},
  },
  navigator: {},
  document: { addEventListener: () => {}, removeEventListener: () => {} },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
})) {
  Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
}

// Mỗi import kèm query riêng để có module state tươi, không dính state test khác
async function freshToast(tag) {
  return import(`../src/services/toast.js?toast-upgrade-${tag}-${Date.now()}-${Math.random()}`);
}

test('dedupe: cùng key đang hiển thị thì giữ cái cũ, không spam thêm', async () => {
  const { toast, dismissToast, subscribeToToasts } = await freshToast('dedupe');
  let latest = [];
  const unsubscribe = subscribeToToasts((items) => { latest = items; });
  const key = `upgrade-dedupe-${Date.now()}`;
  const first = toast('Lỗi đồng bộ', { type: 'error', key });
  const second = toast('Lỗi đồng bộ', { type: 'error', key });
  assert.ok(first !== null);
  assert.equal(second, null, 'key trùng khi còn hiển thị phải bị bỏ qua');
  assert.equal(latest.length, 1, 'chỉ giữ 1 toast cho key trùng');
  dismissToast(first);
  const third = toast('Lỗi đồng bộ', { type: 'error', key });
  assert.ok(third !== null, 'sau khi dismiss thì key được dùng lại');
  unsubscribe();
  dismissToast(third);
});

test('giới hạn tối đa 4 toast hiển thị cùng lúc, cái cũ nhất tự dismiss', async () => {
  const { toast, dismissToast, subscribeToToasts } = await freshToast('limit');
  let latest = [];
  const unsubscribe = subscribeToToasts((items) => { latest = items; });
  const ids = [];
  for (let i = 0; i < 5; i += 1) {
    ids.push(toast(`Tin ${i}`, { type: 'info' }));
  }
  assert.equal(latest.length, 4, `vượt quá 4 toast phải bị cắt, nhận ${latest.length}`);
  const keptIds = new Set(latest.map((t) => t.id));
  assert.ok(!keptIds.has(ids[0]), 'toast cũ nhất phải tự dismiss khi vượt giới hạn');
  assert.ok(keptIds.has(ids[4]), 'toast mới nhất phải được giữ lại');
  unsubscribe();
  latest.slice().forEach((t) => dismissToast(t.id));
});

test('duration error > success (success tự đóng nhanh hơn error)', async () => {
  const captured = [];
  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    captured.push(ms);
    return 0;
  };
  try {
    const { toast } = await freshToast('duration');
    toast('Ok nhanh', { type: 'success' });
    toast('Lỗi đọc kỹ', { type: 'error' });
    assert.equal(captured.length, 2);
    assert.ok(
      captured[1] > captured[0],
      `error (${captured[1]}ms) phải lâu hơn success (${captured[0]}ms)`,
    );
  } finally {
    globalThis.setTimeout = origSetTimeout;
  }
});

test('toast.js source giữ logic dedupe + giới hạn 4 + duration phân biệt', () => {
  const src = readFileSync(join(root, 'src/services/toast.js'), 'utf8');
  assert.ok(src.includes('MAX_TOASTS'), 'thiếu hằng giới hạn toast');
  assert.ok(src.includes('4'), 'giới hạn phải là 4');
  assert.ok(src.includes('slice(1)'), 'thiếu logic đẩy toast cũ nhất ra khỏi queue');
  assert.ok(src.includes('t.key === key'), 'thiếu logic dedupe theo key');
  assert.ok(src.includes('8000'), 'thiếu duration riêng cho error');
});

test('ToastStack.jsx: role status/alert + aria-live + nút đóng aria-label tiếng Việt', () => {
  const jsx = readFileSync(join(root, 'src/components/ToastStack.jsx'), 'utf8');
  assert.ok(jsx.includes('role="status"'), 'thiếu role="status" cho info/success');
  assert.ok(jsx.includes('alert'), 'thiếu role="alert" cho error/warning');
  assert.ok(jsx.includes('aria-live'), 'thiếu aria-live');
  assert.ok(jsx.includes('assertive'), 'error/warning phải dùng aria-live assertive');
  assert.ok(jsx.includes('polite'), 'info/success phải dùng aria-live polite');
  assert.ok(jsx.includes('Đóng thông báo'), 'nút đóng thiếu aria-label tiếng Việt');
  assert.ok(jsx.includes('aria-atomic'), 'thiếu aria-atomic cho thông báo đầy đủ');
});

test('index.css: .toast-stack và .bg-import-container nằm ở top-right (desktop) và top-center (mobile)', () => {
  const css = readCssWithImports('src/index.css');
  // 1. Desktop: top-right
  assert.match(css, /\.toast-stack\s*\{[^}]*top:\s*24px/s, 'desktop: .toast-stack phải có top: 24px');
  assert.match(css, /\.toast-stack\s*\{[^}]*right:\s*24px/s, 'desktop: .toast-stack phải có right: 24px');
  assert.match(css, /\.bg-import-container\s*\{[^}]*top:\s*24px/s, 'desktop: .bg-import-container phải có top: 24px');
  assert.match(css, /\.bg-import-container\s*\{[^}]*right:\s*24px/s, 'desktop: .bg-import-container phải có right: 24px');

  // 2. Mobile: top + align-items: center
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{[^}]*\.toast-stack\s*\{[^}]*top:\s*calc\(12px\s*\+\s*env\(safe-area-inset-top/s, 'mobile: .toast-stack phải có top với safe-area-inset-top');
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{[^}]*\.toast-stack\s*\{[^}]*align-items:\s*center/s, 'mobile: .toast-stack phải căn giữa (align-items: center)');
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{[^}]*\.bg-import-container\s*\{[^}]*top:\s*calc\(12px\s*\+\s*env\(safe-area-inset-top/s, 'mobile: .bg-import-container phải có top với safe-area-inset-top');
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{[^}]*\.bg-import-container\s*\{[^}]*align-items:\s*center/s, 'mobile: .bg-import-container phải căn giữa (align-items: center)');
});

test('index.css: hỗ trợ theme light và dark cho toast và bg-import', () => {
  const css = readCssWithImports('src/index.css');
  assert.ok(css.includes('[data-theme="light"] .toast-item'), 'thiếu style light theme cho .toast-item');
  assert.ok(css.includes('[data-theme="light"] .toast-success'), 'thiếu style light theme cho .toast-success');
  assert.ok(css.includes('[data-theme="light"] .toast-error'), 'thiếu style light theme cho .toast-error');
  assert.ok(css.includes('[data-theme="light"] .toast-info'), 'thiếu style light theme cho .toast-info');
  assert.ok(css.includes('[data-theme="light"] .bg-import-pill'), 'thiếu style light theme cho .bg-import-pill');
  assert.ok(css.includes('[data-theme="light"] .bg-import-toast'), 'thiếu style light theme cho .bg-import-toast');
});

