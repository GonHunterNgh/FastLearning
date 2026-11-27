import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
const headerCss = readCssWithImports('src/index.css');

test('P21: App.jsx có cơ chế pushState và popstate listener an toàn', () => {
  assert.match(appSrc, /window\.addEventListener\('popstate', handlePopState\)/, 'Có listener popstate');
  assert.match(appSrc, /window\.removeEventListener\('popstate', handlePopState\)/, 'Có cleanup listener popstate');
  assert.match(appSrc, /qfView:\s*'study'/, 'Có pushState với qfView: study');
});

test('P22: popstate khôi phục đúng Thư viện khi bấm nút Back', () => {
  assert.match(appSrc, /setShowLibrary\(true\)/, 'Chuyển về Thư viện khi back');
});

test('P23: handleStartGlobalDue và popstate xử lý __global_due__ chuẩn xác không ReferenceError', () => {
  assert.match(appSrc, /setId:\s*'__global_due__'/, 'handleStartGlobalDue đẩy setId __global_due__');
  assert.match(appSrc, /if\s*\(e\.state\.setId === '__global_due__'\)\s*\{\s*setActiveMode\('due'\)/, 'popstate phục hồi due mode cho __global_due__');
  assert.doesNotMatch(appSrc, /handleStartGlobalDue[\s\S]*?targetSetId[\s\S]*?sessionStorage/, 'Không còn ReferenceError targetSetId tự do trong handleStartGlobalDue');
});

test('H21: Header CSS có guard chống tràn cuộn ngang ở max-width 960px', () => {
  assert.match(headerCss, /@media \(max-width: 960px\)/, 'Có media query 960px');
  assert.match(headerCss, /\.set-selector-wrap\s*\{[^}]*max-width:\s*170px/s, 'set-selector-wrap bị giới hạn max-width 170px');
  assert.match(headerCss, /\.header-create-label\s*\{[^}]*display:\s*none/s, 'header-create-label được ẩn để tiết kiệm không gian');
});
