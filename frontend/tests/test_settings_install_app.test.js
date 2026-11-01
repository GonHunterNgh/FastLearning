import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('SettingsModal: contains PWA Install section for users who accessed app without installing', () => {
  const modalPath = path.join(ROOT, 'src/components/SettingsModal.jsx');
  assert.ok(fs.existsSync(modalPath), 'SettingsModal.jsx must exist');
  const src = fs.readFileSync(modalPath, 'utf8');

  // Kiểm tra imports
  assert.match(src, /promptInstall/, 'Must import promptInstall');
  assert.match(src, /isRunningAsInstalledApp/, 'Must import isRunningAsInstalledApp');
  assert.match(src, /detectInAppBrowser/, 'Must import detectInAppBrowser');

  // Kiểm tra UI section
  assert.match(src, /Cài đặt ứng dụng QuizFast/, 'Must contain section title Cài đặt ứng dụng QuizFast');
  assert.match(src, /Cài đặt ngay/, 'Must have Cài đặt ngay button');
  assert.match(src, /✓ Đang chạy trong ứng dụng QuizFast đã cài đặt/, 'Must show installed status when already in app');

  // Kiểm tra guide modal
  assert.match(src, /installGuideType/, 'Must have state for install guide');
  assert.match(src, /3 chấm \(⋮\)/, 'Must contain Android 3-dot menu instructions');
  assert.match(src, /Thêm vào Màn hình chính/, 'Must contain iOS / Android Add to Home Screen instructions');
});
