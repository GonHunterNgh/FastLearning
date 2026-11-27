import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('TDD: index.html KHÔNG còn trỏ tới Google Fonts origin ngoài', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(!html.includes('fonts.googleapis.com'), 'index.html còn fonts.googleapis.com');
  assert.ok(!html.includes('fonts.gstatic.com'), 'index.html còn fonts.gstatic.com');
  assert.ok(!html.includes('fonts.googleapis'), 'còn mọi tham chiếu fonts.googleapis');
});

test('TDD: index.css có @font-face Inter trỏ về /fonts/ local', () => {
  const css = readCssWithImports('src/index.css');
  assert.match(css, /@font-face\s*\{[^}]*font-family:\s*['"]Inter['"]/);
  assert.match(css, /url\(['"]?\/fonts\/inter-/);
  assert.match(css, /font-display:\s*swap/);
});
