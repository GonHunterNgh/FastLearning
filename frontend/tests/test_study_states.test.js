import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const learnContent = fs.readFileSync(path.join(ROOT, 'src/components/LearnMode.jsx'), 'utf8');
const termsContent = fs.readFileSync(path.join(ROOT, 'src/components/TermsList.jsx'), 'utf8');

test('LearnMode shows skeleton card when queue is empty but set still has cards', () => {
  // Nhánh skeleton: reviewQueue rỗng + set còn cards (đang chuyển bộ/khởi tạo)
  assert.match(learnContent, /data-testid="learn-skeleton"/, 'Skeleton branch should exist');
  assert.match(learnContent, /Đang chuẩn bị thẻ học/, 'Skeleton should show waiting text');
  // Tái dùng class/CSS hiện có, không hardcode màu mới
  assert.match(learnContent, /card-face/, 'Skeleton should reuse card-face class');
  assert.match(learnContent, /spin-icon/, 'Skeleton should reuse spin-icon animation class');
  assert.match(learnContent, /var\(--text-secondary\)/, 'Skeleton should use existing theme variable');
});

test('LearnMode shows empty-set state with clear CTA when set has no cards', () => {
  assert.match(learnContent, /initializedCards\.length === 0/, 'Empty-set branch should exist');
  assert.match(learnContent, /data-testid="learn-empty-set"/, 'Empty-set state should exist');
  assert.match(learnContent, /Bộ từ này chưa có thẻ nào/, 'Empty-set should have clear title');
  assert.match(learnContent, /Thêm từ đầu tiên/, 'Empty-set should have create-card CTA');
  assert.match(learnContent, /Quizlet/i, 'Empty-set should mention Quizlet import option');
});

test('TermsList shows friendly empty-state with clear-filter action on zero results', () => {
  // Giữ text tiếng Việt có sẵn trong file
  assert.match(termsContent, /Không tìm thấy từ vựng phù hợp/, 'Search empty-state text should exist');
  assert.match(termsContent, /Chưa có từ nào được gắn sao trong bộ từ này/, 'Starred-filter text should be kept');
  // icon + nút xoá filter
  assert.match(termsContent, /data-testid="terms-empty-search"/, 'Empty-state wrapper should exist');
  assert.match(termsContent, /Xoá bộ lọc/, 'Clear-filter button should exist');
  assert.match(termsContent, /setSearchQuery\(''\)/, 'Clear-filter should reset search query');
  assert.match(termsContent, /setFilterStarred\(false\)/, 'Clear-filter should reset starred filter');
  // Không hardcode màu mới — chỉ dùng var(--*)
  assert.doesNotMatch(termsContent, /color:\s*['"]#10b981['"]/, 'Should use var(--accent-green) instead of hardcoded #10b981');
});
