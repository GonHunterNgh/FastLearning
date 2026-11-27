import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('viewport cho phép người dùng zoom (a11y)', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.ok(!html.includes('user-scalable=no'), 'index.html vẫn cấm zoom (user-scalable=no)');
  assert.ok(!html.includes('maximum-scale=1.0'), 'index.html vẫn cấm zoom (maximum-scale=1.0)');
  assert.ok(html.includes('width=device-width'), 'thiếu viewport cơ bản');
});

test('index.css có focus-visible ring cho các selector từng bị outline:none', () => {
  const css = readCssWithImports('src/index.css');
  assert.ok(css.includes(':focus-visible'), 'index.css thiếu :focus-visible');
  const required = [
    '.btn-create-ipa:focus-visible',
    '.btn-create-ipa-small:focus-visible',
    '.lobby-deck-select:focus-visible',
    '.spelling-deck-mini-select:focus-visible',
    '.spelling-input:focus-visible',
    '.sched-form-select:focus-visible',
    '.sched-form-input:focus-visible',
    '.quiz-option-btn:focus-visible',
  ];
  for (const sel of required) {
    assert.ok(css.includes(sel), `thiếu focus ring: ${sel}`);
  }
});

test('toast stack có aria-live để screen reader đọc lỗi', () => {
  const jsx = readFileSync(join(root, 'src/components/ToastStack.jsx'), 'utf8');
  assert.ok(jsx.includes('aria-live="polite"'), 'ToastStack thiếu aria-live');
  assert.ok(jsx.includes('role="status"'), 'ToastStack thiếu role="status"');
  const css = readCssWithImports('src/index.css');
  const zi = css.match(/\.toast-stack\s*\{[^}]*?z-index:\s*(\d+)/s);
  assert.ok(zi, 'index.css thiếu z-index của .toast-stack');
  assert.ok(Number(zi[1]) > 10000, `toast-stack z-index phải > 10000 (để nổi trên zen-focus 10000), nhận ${zi[1]}`);
});
