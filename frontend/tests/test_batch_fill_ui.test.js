import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('LibraryHome conditionally renders batch fill button and badge strictly when missingCount > 0', () => {
  const libContent = fs.readFileSync(path.join(ROOT, 'src/components/LibraryHome.jsx'), 'utf8');

  // Verify missingCount condition
  assert.match(libContent, /missingCount\s*=\s*Array\.isArray\(s\.cards\)/, 'Must calculate missingCount accurately');
  assert.match(libContent, /missingCount\s*>\s*0\s*&&/, 'Must strictly guard rendering with missingCount > 0');
  assert.match(libContent, /badge-missing-examples/, 'Must render warning badge when missingCount > 0');
  assert.match(libContent, /btn-batch-fill-examples/, 'Must render batch fill button when missingCount > 0');
  assert.match(libContent, /btn-batch-fill-label-desktop/, 'Must include desktop label class');
  assert.match(libContent, /btn-batch-fill-label-mobile/, 'Must include mobile label class');

  // Verify modal trigger
  assert.match(libContent, /setBatchFillTargetSet\(s\)/, 'Must set target set on button click');
  assert.match(libContent, /<BatchFillModal/, 'Must render BatchFillModal when target set is selected');
});

test('TermsList conditionally renders batch fill button strictly when cards have missing examples', () => {
  const termsContent = fs.readFileSync(path.join(ROOT, 'src/components/TermsList.jsx'), 'utf8');

  // Verify guard
  assert.match(termsContent, /terms-btn-batch-fill/, 'Must provide terms-btn-batch-fill button class');
  assert.match(termsContent, /cards\.filter\(\(c\)\s*=>\s*!c\.example\s*\|\|\s*!String\(c\.example\)\.trim\(\)\)\.length\s*>\s*0/, 'Must strictly check missing examples count > 0');
  assert.match(termsContent, /setIsBatchModalOpen\(true\)/, 'Must open BatchFillModal on button click');
  assert.match(termsContent, /<BatchFillModal/, 'Must render BatchFillModal inside TermsList');
});

test('index.css provides responsive styles for desktop (+ Ví dụ (X)) and mobile ([✨ X])', () => {
  const css = readCssWithImports('src/index.css');

  assert.match(css, /\.btn-batch-fill-examples/, 'Must define .btn-batch-fill-examples');
  assert.match(css, /\.btn-batch-fill-label-desktop\s*\{\s*display:\s*inline;/, 'Desktop label must be inline by default');
  assert.match(css, /\.btn-batch-fill-label-mobile\s*\{\s*display:\s*none;/, 'Mobile label must be hidden by default');
  assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*?\.btn-batch-fill-label-desktop\s*\{\s*display:\s*none;/, 'Desktop label must hide on mobile');
  assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*?\.btn-batch-fill-label-mobile\s*\{\s*display:\s*inline;/, 'Mobile label must show on mobile');
});

test('BatchFillModal reports an honest error when 0 examples were created and failures exist', () => {
  const runnerContent = fs.readFileSync(path.join(ROOT, 'src/services/batchExampleRunner.js'), 'utf8');
  const modalContent = fs.readFileSync(path.join(ROOT, 'src/components/BatchFillModal.jsx'), 'utf8');

  // Nhánh fail toàn bộ phải tồn tại: updatedCount === 0 + failures > 0 -> status error,
  // không được rơi xuống màn hình "Hoàn tất / thành công 0 từ".
  assert.match(runnerContent, /res\.updatedCount === 0 && job\.failures/, 'Must branch on total failure in runner');
  assert.match(runnerContent, /job\.status\s*=\s*['"]error['"]/, 'Must switch to error status on total failure');
  assert.match(runnerContent, /AI đang quá tải/, 'Must explain the AI overload in the error message');
  assert.match(modalContent, /status === ['"]error['"]/, 'Modal must render error status');
});

test('BatchFillModal shows the estimated time ONLY while running, with no mechanics leaked', () => {
  const modalContent = fs.readFileSync(path.join(ROOT, 'src/components/BatchFillModal.jsx'), 'utf8');

  // Thời gian dự kiến xuất hiện đúng 1 lần trong modal = chỉ ở màn hình đang chạy;
  // màn hình chờ bấm không thêm thông báo nào ngoài nút tạo như thiết kế gốc.
  const etaCount = (modalContent.match(/Thời gian dự kiến/g) || []).length;
  assert.equal(etaCount, 1, 'Estimated time must appear exactly once (running view only)');
  assert.match(modalContent, /estimate\.low/, 'Estimate must be computed and rendered');

  // Cơ chế bên trong (chia đợt, retry, gom cụm) phải được che kín khỏi UI
  assert.doesNotMatch(modalContent, /tự chia/, 'Must not reveal internal splitting');
  assert.doesNotMatch(modalContent, /gom cụm/, 'Must not reveal internal batching');
  assert.doesNotMatch(modalContent, /phía máy chủ/, 'Must not mention server-side mechanics');
  assert.doesNotMatch(modalContent, /Đã chờ/, 'Must not show an elapsed-time counter');
  assert.doesNotMatch(modalContent, /chỉ cần bấm/, 'Must not add one-press explanation copy');
});
