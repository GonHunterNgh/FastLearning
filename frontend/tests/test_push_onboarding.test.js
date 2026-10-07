import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('onboarding modal: copy ngan gon, du 3 buoc, khong jargon', () => {
  const src = read('src/components/ReminderOnboardingModal.jsx');
  // 3 bước
  assert.ok(src.includes('Thêm app vào màn hình chính'), 'thiếu bước cài PWA');
  assert.ok(src.includes('Bật nhắc học'), 'thiếu bước bật TB');
  assert.ok(src.includes('Mấy giờ nhắc bạn học?'), 'thiếu bước chọn giờ');
  // 1 lưu ý duy nhất ở bước cài
  assert.ok(src.includes('Chỉ khi mở từ icon ngoài màn hình chính mới nhận được thông báo.'), 'thiếu lưu ý PWA');
  // Không jargon kỹ thuật
  for (const w of ['VAPID', 'PushManager', 'subscription', 'trình duyệt']) {
    assert.ok(!src.includes(w), `copy còn jargon "${w}"`);
  }
});

test('pushNotification: co helper PWA + flag onboarding', () => {
  const src = read('src/services/pushNotification.js');
  for (const fn of ['isRunningAsInstalledApp', 'needsPwaInstallGuide', 'hasCompletedPushOnboarding', 'markPushOnboardingDone', 'isIOSDevice']) {
    assert.ok(src.includes(`export function ${fn}`), `thiếu helper ${fn}`);
  }
});

test('App: mo wizard 1 lan sau login', () => {
  const src = read('src/App.jsx');
  assert.ok(src.includes('ReminderOnboardingModal'), 'App chưa móc modal onboarding');
  assert.ok(src.includes('hasCompletedPushOnboarding'), 'App chưa check flag onboarding');
  assert.ok(src.includes('markPushOnboardingDone'), 'App chưa đánh dấu onboarding xong');
});

test('Settings: copy muc thong bao da gon', () => {
  const src = read('src/components/SettingsModal.jsx');
  assert.ok(!src.includes('Nhận thông báo khi giáo viên đăng bài mới'), 'copy dài dòng còn sót');
  assert.ok(src.includes('Tới giờ học, app tự nhắc trên điện thoại.'), 'thiếu copy gọn mới');
});

test('sw + payload: icon thong bao dung logo nen toi', () => {
  const sw = read('public/sw.js');
  assert.ok(sw.includes('/logo-192.png'), 'sw chưa đổi icon logo-192');
  assert.ok(!sw.includes("icon: data.icon || '/favicon.ico'"), 'sw còn fallback favicon cho icon');
});
