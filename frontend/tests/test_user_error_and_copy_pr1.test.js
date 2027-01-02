import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatUserFacingError } from '../src/services/userError.js';
import { getPersonalAnalytics } from '../src/services/analyticsEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function walkJsx(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsx(full, acc);
    else if (entry.name.endsWith('.jsx')) acc.push(full);
  }
  return acc;
}

test('formatUserFacingError preserves actionable errors and hides technical leaks', () => {
  assert.match(
    formatUserFacingError({ status: 401, message: 'Invalid token' }),
    /Phiên đăng nhập đã hết hạn/
  );
  assert.match(
    formatUserFacingError({ status: 403, message: 'Account pending approval' }),
    /chờ duyệt/
  );
  assert.match(
    formatUserFacingError({ status: 429, message: 'Rate limit exceeded' }),
    /giới hạn lượt/
  );
  assert.match(
    formatUserFacingError(new Error('Failed to fetch')),
    /Không có kết nối mạng/
  );
  assert.equal(
    formatUserFacingError({ status: 422, message: 'Tên bộ từ không được để trống.' }),
    'Tên bộ từ không được để trống.'
  );
  assert.equal(
    formatUserFacingError('Missing SPEECH_KEY env var', 'Không phát được âm thanh.'),
    'Không phát được âm thanh.'
  );
  assert.equal(
    formatUserFacingError('HTTP 500 Internal Server Error', 'Thử lại sau.'),
    'Thử lại sau.'
  );
});

test('PR1 copy guard: no SPEECH_KEY, 0ms, 0 token, Shadowing 0đ, mã API, or học phần in components', () => {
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
    'học phần',
    'Học phần',
  ];

  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const raw = fs.readFileSync(file, 'utf8');
    const src = raw
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const phrase of banned) {
      assert.equal(
        src.includes(phrase),
        false,
        `${rel} still contains banned PR1 copy: "${phrase}"`
      );
    }
  }
});

test('PR1 terminology: keeps Streak and syncs Stage 0 label as Chưa học', () => {
  const analytics = getPersonalAnalytics([{ id: 's1', cards: [{ id: 'c1', term: 'test' }] }]);
  assert.equal(analytics.ipuDistribution[0].label, 'Chưa học');

  const analyticsModal = fs.readFileSync(path.join(ROOT, 'src/components/AnalyticsModal.jsx'), 'utf8');
  assert.match(analyticsModal, /Khiên bảo vệ Streak/, 'Must preserve Streak label per user preference');
  assert.doesNotMatch(analyticsModal, /Stage 3\+/, 'Must not expose internal Stage jargon in AnalyticsModal');
});
