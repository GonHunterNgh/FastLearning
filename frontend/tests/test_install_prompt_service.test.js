import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Thiết lập môi trường window & navigator giả lập trước khi import
const store = new Map();
const eventListeners = new Map();

const localStorageMock = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

let currentUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1';
let isStandaloneEnv = false;

const windowMock = {
  addEventListener: (event, handler) => {
    if (!eventListeners.has(event)) eventListeners.set(event, []);
    eventListeners.get(event).push(handler);
  },
  removeEventListener: (event, handler) => {
    const arr = eventListeners.get(event) || [];
    eventListeners.set(event, arr.filter((h) => h !== handler));
  },
  dispatchEvent: (event) => {
    const arr = eventListeners.get(event.type) || [];
    for (const handler of arr) {
      handler(event);
    }
  },
  matchMedia: (query) => ({
    matches: isStandaloneEnv && query.includes('standalone'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
  navigator: {
    get userAgent() {
      return currentUa;
    },
    get standalone() {
      return isStandaloneEnv;
    },
  },
  innerWidth: 390,
};

Object.defineProperty(globalThis, 'window', { value: windowMock, configurable: true, writable: true });
Object.defineProperty(globalThis, 'navigator', { value: windowMock.navigator, configurable: true, writable: true });
Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true, writable: true });

// Import service sau khi globals đã được inject
const installService = await import('../src/services/installPrompt.js');

beforeEach(() => {
  store.clear();
  isStandaloneEnv = false;
  currentUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1';
  installService._resetStateForTesting();
});

test('markAppUsed and hasUsedApp work correctly', () => {
  assert.equal(installService.hasUsedApp(), false);
  installService.markAppUsed();
  assert.equal(installService.hasUsedApp(), true);
  assert.equal(store.get('quizfast_has_used_app'), 'true');
});

test('detectInAppBrowser detects in-app browsers accurately', () => {
  // Safari chuẩn
  currentUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
  assert.equal(installService.detectInAppBrowser(), false);

  // Chrome trên Android chuẩn
  currentUa = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36';
  assert.equal(installService.detectInAppBrowser(), false);

  // Zalo
  currentUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ZaloTheme/light Zalo/23.05.01';
  assert.equal(installService.detectInAppBrowser(), true);

  // Facebook In-App Browser
  currentUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/412.0.0.22.115;FBBV/473829102;FBDV/iPhone14,2;FBMD/iPhone;FBSN/iOS;FBSV/16.5;FBSS/3;FBID/phone;FBLC/vi_VN;FBOP/5]';
  assert.equal(installService.detectInAppBrowser(), true);

  // Instagram
  currentUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 280.0.0.17.112';
  assert.equal(installService.detectInAppBrowser(), true);

  // TikTok
  currentUa = 'Mozilla/5.0 (Linux; Android 13; SM-G998B Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/114.0.5735.196 Mobile Safari/537.36 BytedanceWebview/d8a7c TikTok/30.1.3';
  assert.equal(installService.detectInAppBrowser(), true);

  // Messenger
  currentUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Messenger/412.0.0.22.115';
  assert.equal(installService.detectInAppBrowser(), true);
});

test('shouldShowInstallPrompt: returns false on desktop', () => {
  currentUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  assert.equal(installService.shouldShowInstallPrompt('user1'), false);
});

test('shouldShowInstallPrompt: returns false if already in standalone app', () => {
  isStandaloneEnv = true;
  assert.equal(installService.shouldShowInstallPrompt('user1'), false);
});

test('shouldShowInstallPrompt: returns false if app was already used (quizfast_has_used_app)', () => {
  installService.markAppUsed();
  assert.equal(installService.shouldShowInstallPrompt('user1'), false);
});

test('shouldShowInstallPrompt: returns false if user marked alreadyInstalled', () => {
  installService.markAppAsInstalled('user1');
  assert.equal(installService.shouldShowInstallPrompt('user1'), false);
});

test('shouldShowInstallPrompt: cooldown 14 days on dismiss, and 90 days after 3 dismisses', () => {
  const userId = 'user_test_cooldown';

  // Lần đầu tiên truy cập: nên hiển thị
  assert.equal(installService.shouldShowInstallPrompt(userId), true);

  // Dismiss lần 1
  installService.dismissInstallPrompt(userId);
  assert.equal(installService.shouldShowInstallPrompt(userId), false);

  // Giả lập trôi qua 10 ngày (< 14 ngày): vẫn ẩn
  const key = `quizfast_install_prompt_v1__${userId}`;
  let data = JSON.parse(store.get(key));
  data.dismissedAt = Date.now() - 10 * 86400 * 1000;
  store.set(key, JSON.stringify(data));
  assert.equal(installService.shouldShowInstallPrompt(userId), false);

  // Giả lập trôi qua 15 ngày (> 14 ngày): hiện lại
  data.dismissedAt = Date.now() - 15 * 86400 * 1000;
  store.set(key, JSON.stringify(data));
  assert.equal(installService.shouldShowInstallPrompt(userId), true);

  // Dismiss lần 2
  installService.dismissInstallPrompt(userId);
  assert.equal(installService.shouldShowInstallPrompt(userId), false);

  // Giả lập qua 15 ngày sau lần 2: hiện lại
  data = JSON.parse(store.get(key));
  data.dismissedAt = Date.now() - 15 * 86400 * 1000;
  store.set(key, JSON.stringify(data));
  assert.equal(installService.shouldShowInstallPrompt(userId), true);

  // Dismiss lần 3 (count = 3): im lặng 90 ngày
  installService.dismissInstallPrompt(userId);
  data = JSON.parse(store.get(key));
  assert.equal(data.count, 3);
  assert.equal(installService.shouldShowInstallPrompt(userId), false);

  // Giả lập qua 30 ngày (< 90 ngày): vẫn ẩn
  data.dismissedAt = Date.now() - 30 * 86400 * 1000;
  store.set(key, JSON.stringify(data));
  assert.equal(installService.shouldShowInstallPrompt(userId), false);

  // Giả lập qua 91 ngày (> 90 ngày): hiển thị lại
  data.dismissedAt = Date.now() - 91 * 86400 * 1000;
  store.set(key, JSON.stringify(data));
  assert.equal(installService.shouldShowInstallPrompt(userId), true);
});

test('isInstallable: handles iOS, standalone, and deferredPrompt correctly', () => {
  // Mobile iOS Safari: isInstallable = true
  assert.equal(installService.isInstallable(), true);

  // Standalone: isInstallable = false
  isStandaloneEnv = true;
  assert.equal(installService.isInstallable(), false);
  isStandaloneEnv = false;

  // Android không có deferredPrompt: isInstallable = false
  currentUa = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36';
  assert.equal(installService.isInstallable(), false);

  // Android có deferredPrompt: isInstallable = true
  installService._setDeferredPromptForTesting({ prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'accepted' }) });
  assert.equal(installService.isInstallable(), true);
});

test('promptInstall: returns manual_guide when deferredPrompt is absent', async () => {
  const result = await installService.promptInstall('user1');
  assert.deepEqual(result, { outcome: 'manual_guide' });
});

test('promptInstall: handles accepted choice', async () => {
  let promptCalled = false;
  const mockPrompt = {
    prompt: async () => {
      promptCalled = true;
    },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  };

  installService._setDeferredPromptForTesting(mockPrompt);
  const result = await installService.promptInstall('user1');

  assert.equal(promptCalled, true);
  assert.deepEqual(result, { outcome: 'accepted' });
  assert.equal(installService.getDeferredPrompt(), null);

  // Kiểm tra đã lưu alreadyInstalled
  const data = JSON.parse(store.get('quizfast_install_prompt_v1__user1'));
  assert.equal(data.alreadyInstalled, true);
});

test('promptInstall: handles dismissed choice', async () => {
  const mockPrompt = {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: 'dismissed' }),
  };

  installService._setDeferredPromptForTesting(mockPrompt);
  const result = await installService.promptInstall('user1');

  assert.deepEqual(result, { outcome: 'dismissed' });
});

test('subscribeInstallState: notifies listeners on state changes and unsubscription works', () => {
  let notificationCount = 0;
  let lastPrompt = null;

  const unsubscribe = installService.subscribeInstallState((prompt) => {
    notificationCount++;
    lastPrompt = prompt;
  });

  const dummyPrompt = { id: 'dummy' };
  installService._setDeferredPromptForTesting(dummyPrompt);
  assert.equal(notificationCount, 1);
  assert.equal(lastPrompt, dummyPrompt);

  installService.dismissInstallPrompt('user1');
  assert.equal(notificationCount, 2);

  unsubscribe();
  installService.markAppUsed();
  // Không tăng thêm sau khi unsubscribe
  assert.equal(notificationCount, 2);
});

test('top-level event listeners: handles beforeinstallprompt and appinstalled', () => {
  let preventDefaultCalled = false;
  const dummyEvent = {
    type: 'beforeinstallprompt',
    preventDefault: () => {
      preventDefaultCalled = true;
    },
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  };

  windowMock.dispatchEvent(dummyEvent);
  assert.equal(preventDefaultCalled, true);
  assert.equal(installService.getDeferredPrompt(), dummyEvent);

  // Dispatch appinstalled -> reset deferredPrompt và đánh dấu đã cài
  windowMock.dispatchEvent({ type: 'appinstalled' });
  assert.equal(installService.getDeferredPrompt(), null);
  const guestData = JSON.parse(store.get('quizfast_install_prompt_v1__guest'));
  assert.equal(guestData.alreadyInstalled, true);
});

test('recordInstallPromptImpression: 3 impressions without user action suppresses prompt for 90 days', () => {
  assert.equal(installService.shouldShowInstallPrompt('u_imp'), true);
  installService.recordInstallPromptImpression('u_imp');
  assert.equal(installService.shouldShowInstallPrompt('u_imp'), true);
  installService.recordInstallPromptImpression('u_imp');
  assert.equal(installService.shouldShowInstallPrompt('u_imp'), true);
  // Lần thứ 3
  installService.recordInstallPromptImpression('u_imp');
  // Sau 3 lần hiện không bấm -> tự động ẩn (90 ngày)
  assert.equal(installService.shouldShowInstallPrompt('u_imp'), false);
});
