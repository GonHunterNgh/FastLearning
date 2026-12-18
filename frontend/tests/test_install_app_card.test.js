import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';
import {
  dismissInstallPrompt,
  markAppAsInstalled,
  shouldShowInstallPrompt,
  detectInAppBrowser,
  _resetStateForTesting,
} from '../src/services/installPrompt.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const cardFilePath = path.join(ROOT, 'src/components/InstallAppCard.jsx');
const cssFilePath = path.join(ROOT, 'src/index.css');

test('InstallAppCard: file exists and exports default React component', () => {
  assert.ok(fs.existsSync(cardFilePath), 'InstallAppCard.jsx must exist at frontend/src/components/InstallAppCard.jsx');
  const source = fs.readFileSync(cardFilePath, 'utf8');
  assert.match(source, /export default function InstallAppCard\s*\(/, 'Must export default function InstallAppCard');
});

test('InstallAppCard: accepts userId, onClose, onInstalled, forceShow props', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');
  assert.match(source, /userId/, 'Must accept userId prop');
  assert.match(source, /onClose/, 'Must accept onClose prop');
  assert.match(source, /onInstalled/, 'Must accept onInstalled prop');
});

test('InstallAppCard: Floating Card layout matches specifications (bottom, glassmorphism, safe-area)', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  // Vị trí nổi ở đáy màn hình
  assert.match(
    source,
    /fixed bottom-4 sm:bottom-6 left-4 right-4 max-w-md mx-auto z-40/,
    'Must have Tailwind classes for floating bottom card'
  );

  // Safe area inset bottom
  assert.match(
    source,
    /env\(safe-area-inset-bottom,\s*0px\)/,
    'Must handle iOS safe-area-inset-bottom'
  );

  // Theme tối màu / Glassmorphism
  assert.match(source, /backdropFilter:\s*['"]blur\(16px\)['"]/, 'Must include backdrop-filter blur for glassmorphism');
  assert.match(source, /rgba\(15,\s*23,\s*42/, 'Must use dark theme background color (#0f172a / #1e1b4b)');
  assert.match(source, /rounded-2xl/, 'Must have rounded-2xl border radius');
});

test('InstallAppCard: renders app icon 44x44/48x48, title, and description correctly', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  // App icon /icon-192.png with dimensions (fixed from missing /logo192.png)
  assert.match(source, /src=["']\/icon-192\.png["']/, 'Must render /icon-192.png');
  assert.match(source, /width=["']44["']|width:\s*44|width:\s*48/, 'Icon must be 44x44 or 48x48');

  // Title: "Cài ứng dụng QuizFast"
  assert.match(source, /Cài ứng dụng QuizFast/, 'Must contain title "Cài ứng dụng QuizFast"');

  // Description: "Học mượt hơn, hỗ trợ phát âm offline"
  assert.match(
    source,
    /Học mượt hơn,\s*hỗ trợ phát âm offline/,
    'Must contain subtitle "Học mượt hơn, hỗ trợ phát âm offline"'
  );
});

test('InstallAppCard: renders action buttons with proper styles and icons', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  // Nút chính "Cài đặt" với icon Download/Sparkles
  assert.match(source, /install-app-btn-primary|btn-install-app/, 'Must have primary install button class');
  assert.match(source, />\s*Cài đặt\s*</, 'Primary button must show label "Cài đặt"');
  assert.match(source, /<Download\s+size=/, 'Primary button must include Download icon');
  assert.match(source, /#4255ff|bg-indigo-600/, 'Primary button must have indigo/QuizFast gradient or background');

  // Nút phụ "✕" để đóng
  assert.match(source, /install-app-btn-close/, 'Must have close button class');
  assert.match(source, /<X\s+size=/, 'Close button must include X icon');
});

test('InstallAppCard: handles close button click (calls dismissInstallPrompt and onClose)', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  assert.match(source, /dismissInstallPrompt\(userId\)/, 'Must call dismissInstallPrompt with userId on close');
  assert.match(source, /typeof onClose === 'function'/, 'Must safely call onClose callback if provided');
  assert.match(source, /setIsVisible\(false\)/, 'Must hide card when dismissed');
});

test('InstallAppCard: handles install button click (detects in-app browser, iOS, or calls promptInstall)', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  // In-App browser check
  assert.match(source, /detectInAppBrowser\(\)/, 'Must check detectInAppBrowser() on install click');

  // iOS check
  assert.match(source, /isIOSDevice\(\)/, 'Must check isIOSDevice() on install click');

  // promptInstall call
  assert.match(source, /promptInstall\(userId\)/, 'Must call promptInstall(userId) for Android/desktop');
  assert.match(source, /res\?\.outcome === 'accepted'/, 'Must handle accepted outcome');
  assert.match(source, /typeof onInstalled === 'function'/, 'Must call onInstalled callback on success');
});

test('InstallAppCard: renders iOS 3-step guide Bottom Sheet with "Tôi đã có app rồi" button', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  // Bottom Sheet container
  assert.match(source, /install-app-sheet/, 'Must have install-app-sheet class');
  assert.match(source, /rounded-t-3xl/, 'Must have rounded-t-3xl for bottom sheet design');

  // 3 bước hướng dẫn trực quan
  assert.match(source, /Chia sẻ/, 'Step 1 must mention Chia sẻ (Share)');
  assert.match(source, /Thêm vào Màn hình chính/, 'Step 2 must mention "Thêm vào Màn hình chính"');
  assert.match(source, /Thêm/, 'Step 3 must mention Bấm "Thêm"');

  // Nút "Tôi đã có app rồi"
  assert.match(source, /Tôi đã có app rồi/, 'Must include button "Tôi đã có app rồi"');
  assert.match(source, /markAppAsInstalled\(userId\)/, 'Must call markAppAsInstalled(userId) when user has the app');
});

test('InstallAppCard: renders In-App Browser guide Bottom Sheet with Copy Link button', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  // Thông báo In-App Browser
  assert.match(
    source,
    /Trình duyệt trong ứng dụng không hỗ trợ cài đặt app/,
    'Must warn user about in-app browser limitations'
  );
  assert.match(
    source,
    /Vui lòng mở bằng Safari \(iOS\) hoặc Chrome \(Android\)/,
    'Must advise opening in Safari or Chrome'
  );

  // Nút Sao chép liên kết
  assert.match(source, /Sao chép liên kết/, 'Must have "Sao chép liên kết" button');
  assert.match(source, /clipboard\.writeText/, 'Must copy current URL using navigator.clipboard');
  assert.match(source, /toast\(['"]Đã sao chép liên kết!['"]/, 'Must trigger toast notification on copy');
});

test('InstallAppCard: accessibility requirements (WCAG, aria-labels, roles, Escape key)', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');

  // Roles
  assert.match(source, /role=["']region["']|role=["']dialog["']/, 'Must include ARIA role for assistive tech');
  assert.match(source, /role=["']dialog["']/, 'Bottom sheet must have role="dialog"');
  assert.match(source, /aria-modal=["']true["']/, 'Bottom sheet must have aria-modal="true"');

  // Aria labels
  assert.match(source, /aria-label=["']Cài đặt QuizFast["']/, 'Card must have aria-label for title');
  assert.match(source, /aria-label=["']Đóng thông báo cài đặt["']/, 'Close button must have descriptive aria-label');
  assert.match(source, /aria-label=["']Đóng hướng dẫn["']/, 'Sheet close button must have descriptive aria-label');

  // Escape key handler
  assert.match(source, /e\.key === ['"]Escape['"]/, 'Must handle Escape key to dismiss');
});

test('index.css: contains styles and animations for install-app-card and sheet', () => {
  const css = readCssWithImports('src/index.css');

  assert.match(css, /\.install-app-card-wrapper/, 'Must style .install-app-card-wrapper');
  assert.match(css, /@keyframes cardSlideUp/, 'Must define @keyframes cardSlideUp');
  assert.match(css, /@keyframes sheetSlideUp/, 'Must define @keyframes sheetSlideUp');
  assert.match(css, /\.animate-sheet-slide-up/, 'Must define .animate-sheet-slide-up');
});

test('Integration with installPrompt service: dismissal and alreadyInstalled update state correctly', () => {
  // Test Mock Storage and State
  const mockStorage = {};
  global.localStorage = {
    getItem: (k) => mockStorage[k] || null,
    setItem: (k, v) => {
      mockStorage[k] = String(v);
    },
    removeItem: (k) => {
      delete mockStorage[k];
    },
    clear: () => {
      Object.keys(mockStorage).forEach((k) => delete mockStorage[k]);
    },
  };

  global.window = {
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const testUser = 'user_test_card_123';

  // 1. Initially shouldShowInstallPrompt is true for mobile iPhone
  assert.equal(shouldShowInstallPrompt(testUser), true);

  // 2. Dismissing prompt sets dismissedAt
  dismissInstallPrompt(testUser);
  assert.equal(shouldShowInstallPrompt(testUser), false);

  // 3. Marking alreadyInstalled
  markAppAsInstalled(testUser);
  const data = JSON.parse(mockStorage['quizfast_install_prompt_v1__' + testUser]);
  assert.equal(data.alreadyInstalled, true);

  // 4. In-App browser detection
  global.window.navigator.userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5) AppleWebKit/605.1.15 Mobile/15E148 Zalo/23.05.01';
  assert.equal(detectInAppBrowser(), true);

  _resetStateForTesting();
});

test('InstallAppCard: contains Android manual sheet instructions when guideType is android', () => {
  const source = fs.readFileSync(cardFilePath, 'utf8');
  assert.match(source, /guideType === 'android'/, 'Must support guideType android');
  assert.match(source, /3 chấm/, 'Must mention 3-dot menu for Android Chrome');
  assert.match(source, /Cài đặt ứng dụng/, 'Must mention Install App menu item');
  assert.match(source, /recordInstallPromptImpression/, 'Must track impressions to protect against spam');
});
