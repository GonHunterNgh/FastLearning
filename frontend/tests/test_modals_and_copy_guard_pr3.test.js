import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walkJsx(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsx(full, acc);
    else if (entry.name.endsWith('.jsx')) acc.push(full);
  }
  return acc;
}

test('PR3 Modals: Settings removes numbered sections & duplicate shortcuts, keeps direct Restore & legal links', () => {
  const settings = read('src/components/SettingsModal.jsx');
  const app = read('src/App.jsx');

  assert.doesNotMatch(settings, /1\.\s*Giọng đọc/);
  assert.doesNotMatch(settings, /4\.\s*Cẩm nang phím tắt/);
  assert.doesNotMatch(settings, /6\.\s*Tài khoản/);
  assert.match(settings, /Sao lưu dữ liệu/);
  assert.match(settings, /Khôi phục từ tệp/);
  assert.match(settings, /Xem phím tắt &amp; Hướng dẫn/);
  assert.match(settings, /Đổi mục tiêu học/);
  // Legal compliance preserved
  assert.match(settings, /href="\/privacy"/);
  assert.match(settings, /href="\/terms"/);
  assert.match(settings, /Luật 91\/2025\/QH15/);
  assert.match(settings, /Xóa tài khoản/);
  // Settings -> Help opens Help BEFORE closing Settings so historyAdapter removes non-top sentinel cleanly (no double history.back())
  assert.match(app, /onOpenHelp:\s*\(\)\s*=>\s*\{\s*openModal\(MODAL_IDS\.HELP\);\s*closeModal\(MODAL_IDS\.SETTINGS\);/);
});

test('PR3 DailyDueGreetingModal: single primary CTA, separates review/new counts, preserves Streak & bounded picker scroll', () => {
  const daily = read('src/components/DailyDueGreetingModal.jsx');
  assert.match(daily, /hasDueWork/);
  assert.match(daily, /Hôm nay đã xong/);
  assert.match(daily, /Streak \$\{streakData\.currentStreak\} ngày/);
  assert.doesNotMatch(daily, /Ôn nhanh 2 phút/);
  assert.match(daily, /Ôn nhanh · \{microSprintCount\} từ/);
  assert.match(daily, /maxHeight:\s*200/);
  assert.match(daily, /overscrollBehavior:\s*'contain'/);
});

test('PR3 App-wide copy guard: zero system/dev-speak jargon across all JSX components', () => {
  const files = walkJsx(path.join(ROOT, 'src/components'));
  const banned = [
    'SPEECH_KEY',
    'mã API trong Cài đặt',
    'mã kết nối AI trong Cài đặt',
    'Shadowing 0đ',
    '0 token AI',
    'phát âm chuẩn 0ms',
    'máy chủ không quét link hộ',
    'không hỗ trợ PWA',
    'giờ cố định mặc định của hệ thống',
    'bộ nhớ đệm',
    'bộ nhớ tạm',
    'Streak Freeze',
    'Chế độ Trải nghiệm Khách',
    'Xem HDSD',
    '(Light Mode)',
    '(Dark Mode)',
    '(Emotion)',
    'IPU (Spaced Repetition)',
    'Stage (Cấp độ nhớ)',
    'Ôn nhanh 2 phút',
    'học phần',
    'Học phần',
  ];

  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const stripped = fs
      .readFileSync(file, 'utf8')
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const phrase of banned) {
      assert.equal(
        stripped.includes(phrase),
        false,
        `${rel} still contains banned UI jargon: "${phrase}"`
      );
    }
  }
});
