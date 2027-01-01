import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(root, 'public', 'landing-quizfast-public.html'), 'utf8');

test('landing: khong con claim chua kiem chung (gap 3 lan / 3 giay / 90%)', () => {
  for (const s of ['gấp 3 lần', '3 giây', '90%']) {
    assert.ok(!src.includes(s), `landing còn claim "${s}"`);
  }
});

test('landing: khong nhac tien bac (Mien phi / free / Plus / phi / gia / dat do)', () => {
  assert.ok(!src.includes('Miễn phí'), 'còn "Miễn phí"');
  assert.ok(!src.includes('MIỄN PHÍ'), 'còn "MIỄN PHÍ"');
  assert.ok(!/free/i.test(src), 'còn "free"');
  assert.ok(!/plus/i.test(src), 'còn "Plus"');
  assert.ok(!src.includes('phí'), 'còn "phí"');
  assert.ok(!src.includes('giá'), 'còn "giá"');
  assert.ok(!src.includes('đắt đỏ'), 'còn "đắt đỏ"');
});

test('landing: da xoa banner pending-notice-banner', () => {
  assert.ok(!src.includes('pending-notice-banner'), 'còn "pending-notice-banner"');
});

test('landing: SpeechSynthesisUtterance khong còn là nguồn phát chính', () => {
  const audioIdx = src.indexOf('demo-journey.mp3') !== -1 ? src.indexOf('demo-journey.mp3') : src.indexOf('demo-persist-nova.mp3');
  assert.ok(audioIdx !== -1, 'thiếu file demo audio');
  assert.ok(src.includes('new Audio'), 'thiếu new Audio()');
  const synthIdx = src.indexOf('SpeechSynthesisUtterance');
  if (synthIdx !== -1) {
    assert.ok(synthIdx > audioIdx, 'SpeechSynthesisUtterance vẫn là nguồn phát chính');
  }
});

test('landing: co audio demo that + register that + link /app', () => {
  assert.ok(src.includes('demo-journey.mp3') || src.includes('demo-persist-nova.mp3'), 'thiếu demo audio mp3');
  assert.ok(src.includes('/api/auth/register'), 'thiếu "/api/auth/register"');
  assert.ok(src.includes('"/home"'), 'thiếu \'"/home"\'');
});

test('landing: tu de hieu, khong jargon (Azure / Spaced Repetition / Collocations / Tru cot)', () => {
  for (const s of ['Azure', 'Spaced Repetition', 'ngắt quãng', 'Collocations', 'Trụ cột']) {
    assert.ok(!src.includes(s), `landing còn jargon "${s}"`);
  }
});

test('landing: chi quang cao bo tu co that', () => {
  const noOptions = src.replace(/<option>.*?<\/option>/gs, '');
  for (const s of ['Oxford 3000', 'TOEIC', 'Viết Email']) {
    assert.ok(!noOptions.includes(s), `landing còn bộ từ không có thật "${s}"`);
  }
  assert.ok(src.includes('Trải nghiệm nhanh'), 'thiếu bộ demo có thật');
});

test('landing: co hieu ung reveal + giam chuyen dong', () => {
  assert.ok(src.includes('IntersectionObserver'), 'thiếu reveal khi cuộn');
  assert.ok(src.includes('prefers-reduced-motion'), 'thiếu tôn trọng giảm chuyển động');
});

test('landing: chi giao dien sang, logo viet lien QuizFast', () => {
  assert.ok(!src.includes('[data-theme="dark"]'), 'landing còn block dark mode');
  assert.ok(!src.includes('toggleTheme'), 'landing còn nút chuyển theme');
  assert.ok(src.includes('>QuizFast</a>'), 'logo phải viết liền QuizFast');
});

test('landing: modal co dang nhap + ma moi, khong hoi nhu cau', () => {
  assert.ok(src.includes('/api/auth/login'), 'thiếu đăng nhập');
  assert.ok(src.includes('regInvite'), 'thiếu ô mã mời');
  assert.ok(!src.includes('regGoal'), 'còn hỏi nhu cầu học');
});

test('landing: co nen luoi 3D + meo bay', () => {
  assert.ok(src.includes('space-grid'), 'thiếu nền lưới 3D');
  assert.ok(src.includes('spaceCat'), 'thiếu mèo bay');
});

test('landing: checkbox dong y dieu khoan mac dinh chua tick va chan Google Sign-In', () => {
  const cbMatch = src.match(/<input[^>]*id="landingPrivacyCheckbox"[^>]*>/);
  assert.ok(cbMatch, 'thiếu checkbox landingPrivacyCheckbox');
  assert.ok(!/\bchecked\b/i.test(cbMatch[0]), 'checkbox không được tick sẵn theo Luật 91/2025/QH15');
  assert.ok(src.includes('function toggleLandingGoogleState()'), 'thiếu hàm khóa/mở nút Google theo checkbox');
  assert.ok(src.includes('function handleConsentGateClick()'), 'thiếu handler nhắc tick khi bấm nút Google bị khóa');
  assert.match(
    src,
    /async function handleLandingGoogleCredential[\s\S]*?landingPrivacyCheckbox[\s\S]*?!cb \|\| !cb\.checked[\s\S]*?\/api\/auth\/google/,
    'Google callback phải kiểm tra lại cb.checked trước khi gọi /api/auth/google'
  );
  assert.match(
    src,
    /async function handleRegisterSubmit[\s\S]*?landingPrivacyCheckbox[\s\S]*?!cb \|\| !cb\.checked[\s\S]*?\/api\/auth\/register/,
    'Form đăng ký phải kiểm tra lại cb.checked trước khi gọi /api/auth/register'
  );
  assert.ok(src.includes("privacy_accepted: true, privacy_version: 'v2.0'"), 'payload đăng nhập/đăng ký phải gửi privacy_accepted: true và privacy_version v2.0');
  assert.ok(src.includes('href="/privacy"') && src.includes('href="/terms"'), 'thiếu link /privacy và /terms');
});
