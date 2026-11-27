import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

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

test('App: mo wizard tren mobile va standalone app khi permission default', () => {
  const src = read('src/App.jsx');
  assert.ok(src.includes('ReminderOnboardingModal'), 'App chưa móc modal onboarding');
  assert.ok(src.includes('hasCompletedPushOnboarding'), 'App chưa check flag onboarding');
  assert.ok(src.includes('markPushOnboardingDone'), 'App chưa đánh dấu onboarding xong');
  assert.ok(src.includes('isRunningAsInstalledApp()'), 'App chưa ưu tiên hỏi bật thông báo trong standalone PWA');
  assert.ok(src.includes("perm !== 'default'"), 'App chưa kiểm tra permission state default');
});

test('ReminderOnboardingModal: luu gio an toan cho ca user chua dang nhap / offline', () => {
  const src = read('src/components/ReminderOnboardingModal.jsx');
  assert.ok(src.includes('getAuthToken'), 'Modal thiếu check auth token');
  assert.ok(src.includes('quizfast_user_v1'), 'Modal thiếu fallback lưu localStorage');
});

test('Settings: copy muc thong bao da gon', () => {
  const src = read('src/components/SettingsModal.jsx');
  assert.ok(!src.includes('Nhận thông báo khi giáo viên đăng bài mới'), 'copy dài dòng còn sót');
  assert.ok(src.includes('Tới giờ học, app tự nhắc trên điện thoại.'), 'thiếu copy gọn mới');
});

test('Settings: cong tac bat/tat, khong chu Web Push, chi hien tren dien thoai', () => {
  const src = read('src/components/SettingsModal.jsx');
  assert.ok(src.includes('role="switch"'), 'thiếu công tắc bật/tắt');
  assert.ok(src.includes('push-mobile-only'), 'thiếu class mobile-only');
  assert.ok(src.includes('Nhắc học mỗi ngày'), 'thiếu tiêu đề gọn');
  assert.ok(src.includes('(24 giờ)'), 'thiếu ghi chú giờ 24h');
  for (const w of ['Web Push', 'Đã kích hoạt', 'Bật lại trên thiết bị này', 'Cập nhật lại quyền']) {
    assert.ok(!src.includes(w), `copy còn chữ kỳ "${w}"`);
  }
  const css = readCssWithImports('src/index.css');
  assert.ok(css.includes('.push-mobile-only'), 'CSS chưa ẩn mục push trên desktop');
  assert.ok(css.includes('min-width: 769px'), 'thiếu media query desktop');
});

test('Header dropdown: khong tran man hinh mobile', () => {
  const css = readCssWithImports('src/index.css');
  const m = css.match(/@media\s*\(max-width:\s*768px\)\s*\{[^}]*\.set-select-dropdown\s*\{[^}]*\}/s);
  assert.ok(m, 'thiếu CSS neo dropdown trong viewport mobile');
  assert.ok(m[0].includes('right: 0'), 'dropdown mobile phải neo mép phải');
});

test('sw + payload: icon thong bao dung icon hop le, khong 404', () => {
  const sw = read('public/sw.js');
  assert.ok(sw.includes('/favicon.svg') || sw.includes('/icon-192.png'), 'sw phải dùng icon hợp lệ');
  assert.ok(!sw.includes("icon: data.icon || '/favicon.ico'"), 'sw còn fallback favicon cho icon');
});

test('Settings & Onboarding: ho tro 3 gio co dinh he thong + toi da 3 khung gio rieng (tong 6 thong bao/ngay)', () => {
  const settingsSrc = read('src/components/SettingsModal.jsx');
  assert.ok(settingsSrc.includes('MAX_DAILY_REMINDERS = 3'), 'Settings chưa giới hạn tối đa 3 khung giờ riêng');
  assert.ok(settingsSrc.includes('07:59') && settingsSrc.includes('12:29') && settingsSrc.includes('20:29'), 'Settings thiếu 3 khung giờ cố định hệ thống');
  assert.ok(settingsSrc.includes('MAX_TOTAL_REMINDERS = 6'), 'Settings thiếu tổng tối đa 6 thông báo');
  assert.ok(settingsSrc.includes('+ Thêm giờ nhắc'), 'Settings thiếu nút thêm giờ nhắc học');
  assert.ok(settingsSrc.includes('handleAddReminderSlot'), 'Settings thiếu hàm thêm khung giờ nhắc');
  assert.ok(settingsSrc.includes('handleRemoveReminderSlot'), 'Settings thiếu hàm xóa khung giờ nhắc');

  const onboardSrc = read('src/components/ReminderOnboardingModal.jsx');
  assert.ok(onboardSrc.includes('MAX_SLOTS = 3'), 'Onboarding chưa hỗ trợ tối đa 3 khung giờ riêng');
  assert.ok(onboardSrc.includes('07:59') && onboardSrc.includes('12:29') && onboardSrc.includes('20:29'), 'Onboarding thiếu 3 khung giờ cố định');
  assert.ok(onboardSrc.includes('+ Thêm giờ nhắc'), 'Onboarding thiếu nút thêm giờ nhắc');
});
