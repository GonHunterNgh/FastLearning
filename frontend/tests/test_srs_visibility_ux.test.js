import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getSRSStats,
  getCardSrsSummary,
  formatDueDateShort,
} from '../src/services/srsEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('getSRSStats tách từ cần ôn (đã học, tới hạn) và từ mới tới hạn', () => {
  const today = '2026-11-01';
  const cards = [
    { id: 'a', srs: { stage: 1, dueDate: '2026-11-01', lastReviewedDate: '2026-10-31', state: 'learning' } },
    { id: 'b', srs: { stage: 3, dueDate: '2026-10-30', lastReviewedDate: '2026-10-26', state: 'learning' } },
    { id: 'c', srs: { stage: 0, dueDate: '2026-11-01', lastReviewedDate: null, state: 'new' } },
    { id: 'd' },
    { id: 'e', srs: { stage: 2, dueDate: '2026-11-03', lastReviewedDate: '2026-11-01', state: 'learning' } },
  ];
  const stats = getSRSStats(cards, today);
  assert.equal(stats.dueCount, 4, 'dueCount vẫn gộp toàn bộ thẻ tới hạn như cũ');
  assert.equal(stats.reviewDueCount, 2, 'chỉ 2 thẻ đã học tới hạn ôn');
  assert.equal(stats.newDueCount, 2, 'chỉ 2 thẻ mới tới hạn');
  assert.equal(stats.reviewDueCount + stats.newDueCount, stats.dueCount);
});

test('getCardSrsSummary: thẻ mới vs thẻ đã học, ngày ôn định dạng dd/MM', () => {
  assert.equal(formatDueDateShort('2026-11-02'), '02/11');
  assert.equal(formatDueDateShort('2026-01-05'), '05/01');
  assert.equal(formatDueDateShort(''), '');
  assert.equal(formatDueDateShort(null), '');
  assert.equal(formatDueDateShort('khong-phai-ngay'), '');

  assert.equal(getCardSrsSummary({ id: 'x' }).isNew, true, 'thẻ chưa có srs là thẻ mới');
  assert.equal(
    getCardSrsSummary({ id: 'x2', srs: { stage: 0, dueDate: '2026-11-01', state: 'new' } }).isNew,
    true,
    'thẻ stage 0 / state new là thẻ mới'
  );

  const learned = getCardSrsSummary({
    id: 'y',
    srs: { stage: 2, dueDate: '2026-11-02', lastReviewedDate: '2026-10-31', state: 'learning' },
  });
  assert.equal(learned.isNew, false);
  assert.equal(learned.stage, 2);
  assert.equal(learned.dueDate, '2026-11-02');
  assert.equal(learned.dueShort, '02/11');
});

test('TermsList hiển thị Stage + ngày ôn tiếp theo cho từng thẻ', () => {
  const src = readSrc('src/components/TermsList.jsx');
  assert.match(src, /getCardSrsSummary/, 'TermsList phải lấy tóm tắt SRS từng thẻ');
  assert.match(src, /Ôn tiếp:/, 'Thẻ đã học phải hiện ngày ôn tiếp theo');
  assert.match(src, /Từ mới • Chưa học/, 'Thẻ mới phải hiện trạng thái chưa học');
  assert.match(src, /term-srs-line/, 'Dòng SRS dùng class riêng để giữ layout gọn');
});

test('LearnMode hiện cờ 1/2 khi thẻ đang học lại theo Two-Flag', () => {
  const src = readSrc('src/components/LearnMode.jsx');
  assert.match(src, /isRelearnHalfway/, 'LearnMode phải tính trạng thái học lại 1/2 từ masteryFlags + forgottenIds');
  assert.match(src, /Đã thuộc 1\/2/, 'Phải hiện nhãn Đã thuộc 1/2 trên thẻ đang học lại');
  assert.match(src, /relearn-flag-badge/, 'Nhãn cờ dùng class riêng');
});

test('LibraryHome in tách số từ cần ôn và số từ mới, bỏ nhãn gộp', () => {
  const src = readSrc('src/components/LibraryHome.jsx');
  assert.match(src, /reviewDueCount\} từ cần ôn/, 'Phải in số từ cần ôn đã tách');
  assert.match(src, /newDueCount\} từ mới/, 'Phải in số từ mới đã tách');
  assert.doesNotMatch(src, /dueCount\} cần ôn hôm nay/, 'Không còn nhãn gộp "N cần ôn hôm nay" ở hàng học phần');
});

test('DailyDueGreetingModal tách tổng từ cần ôn và từ mới trong câu chào', () => {
  const src = readSrc('src/components/DailyDueGreetingModal.jsx');
  assert.match(src, /totalReviewDueCount/, 'Dialog chào phải tính tổng từ cần ôn riêng');
  assert.match(src, /totalNewDueCount/, 'Dialog chào phải tính tổng từ mới riêng');
  assert.doesNotMatch(src, /từ vựng cần ôn tập để nhớ lâu hơn/, 'Không còn câu gộp toàn bộ từ tới hạn thành "cần ôn tập"');
  assert.doesNotMatch(src, /Ôn gộp tất cả từ đến hạn hôm nay/, 'Nút CTA chào không dùng nhãn Ôn gộp gây hiểu nhầm');
  assert.match(src, /globalDueCtaLabel/, 'CTA modal chào phải dùng nhãn phân tách');
});

test('Header phân tách từ cần ôn và từ mới ở nút học tổng, bỏ nhãn Ôn gộp', () => {
  const src = readSrc('src/components/Header.jsx');
  assert.match(src, /globalDueButtonLabel/, 'Header phải tính nhãn riêng cho nút học tổng');
  assert.doesNotMatch(src, /Ôn gộp tất cả từ đến hạn hôm nay/, 'Header không dùng nhãn Ôn gộp gây hiểu nhầm');
});

test('App.jsx không còn tiêu đề Ôn gộp tất cả từ đến hạn', () => {
  const src = readSrc('src/App.jsx');
  assert.doesNotMatch(src, /title:\s*['"]⚡ Ôn gộp tất cả từ đến hạn hôm nay['"]/, 'App.jsx không dùng tiêu đề Ôn gộp gây hiểu nhầm');
  assert.match(src, /title:\s*['"](?:⚡\s*)?Học tất cả từ đến hạn hôm nay['"]/, 'App.jsx dùng tiêu đề Học tất cả từ đến hạn');
});
