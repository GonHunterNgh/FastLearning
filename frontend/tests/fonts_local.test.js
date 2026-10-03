import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('TDD: index.html KHÔNG còn trỏ tới Google Fonts origin ngoài', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(!html.includes('fonts.googleapis.com'), 'index.html còn fonts.googleapis.com');
  assert.ok(!html.includes('fonts.gstatic.com'), 'index.html còn fonts.gstatic.com');
  assert.ok(!html.includes('fonts.googleapis'), 'còn mọi tham chiếu fonts.googleapis');
});

test('TDD: index.css có @font-face Inter trỏ về /fonts/ local', () => {
  const css = readFileSync(path.join(root, 'src', 'index.css'), 'utf8');
  assert.match(css, /@font-face\s*\{[^}]*font-family:\s*['"]Inter['"]/);
  assert.match(css, /url\(['"]?\/fonts\/inter-/);
  assert.match(css, /font-display:\s*swap/);
});

test('TDD: đủ 10 file woff2 (5 trọng lượng × latin + vietnamese)', () => {
  const dir = path.join(root, 'public', 'fonts');
  assert.ok(existsSync(dir), 'Thư mục frontend/public/fonts chưa tồn tại');
  const woff2 = readdirSync(dir).filter((f) => f.endsWith('.woff2'));
  assert.ok(woff2.length >= 10, `Chỉ có ${woff2.length} file woff2, cần >= 10`);
});
