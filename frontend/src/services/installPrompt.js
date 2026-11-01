// Service quản lý sự kiện cài đặt PWA và logic thông báo trên thiết bị di động
import { isMobileDevice, isIOSDevice, isRunningAsInstalledApp } from './pushNotification.js';

let deferredPrompt = null;
const listeners = new Set();

function notifyListeners() {
  for (const listener of listeners) {
    try {
      listener(deferredPrompt);
    } catch (e) {
      console.warn('installPrompt listener error:', e);
    }
  }
}

// Lắng nghe sự kiện cài đặt PWA ngay khi import module để không lỡ sự kiện trước khi React mount
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    // Ngăn chặn prompt mặc định của Chrome để ứng dụng tự điều phối thời điểm hiển thị
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    deferredPrompt = e;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    markAppAsInstalled();
    notifyListeners();
  });
}

const HAS_USED_APP_KEY = 'quizfast_has_used_app';
const PROMPT_KEY_PREFIX = 'quizfast_install_prompt_v1__';

function resolveUserId(userId) {
  if (userId) return String(userId);
  if (typeof localStorage !== 'undefined') {
    try {
      const u = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
      if (u?.id) return String(u.id);
    } catch {}
  }
  return 'guest';
}

function getPromptData(userId) {
  try {
    if (typeof localStorage === 'undefined') {
      return { dismissedAt: 0, count: 0, impressions: 0, alreadyInstalled: false };
    }
    const uid = resolveUserId(userId);
    const raw = localStorage.getItem(PROMPT_KEY_PREFIX + uid);
    if (!raw) return { dismissedAt: 0, count: 0, impressions: 0, alreadyInstalled: false };
    const parsed = JSON.parse(raw);
    return {
      dismissedAt: Number(parsed?.dismissedAt) || 0,
      count: Number(parsed?.count) || 0,
      impressions: Number(parsed?.impressions) || 0,
      alreadyInstalled: Boolean(parsed?.alreadyInstalled),
    };
  } catch {
    return { dismissedAt: 0, count: 0, impressions: 0, alreadyInstalled: false };
  }
}

function savePromptData(userId, data) {
  try {
    if (typeof localStorage === 'undefined') return;
    const uid = resolveUserId(userId);
    localStorage.setItem(PROMPT_KEY_PREFIX + uid, JSON.stringify(data));
  } catch (err) {
    console.warn('Failed to save install prompt data:', err);
  }
}

export function getDeferredPrompt() {
  return deferredPrompt;
}

export function isInstallable() {
  if (typeof window === 'undefined') return false;
  if (isRunningAsInstalledApp()) return false;
  if (deferredPrompt) return true;
  if (isIOSDevice() && !isRunningAsInstalledApp()) return true;
  return false;
}

export function shouldShowInstallPrompt(userId) {
  if (typeof window === 'undefined') return false;
  if (!isMobileDevice()) return false;
  if (isRunningAsInstalledApp()) return false;
  if (hasUsedApp()) return false;

  const data = getPromptData(userId);
  if (data.alreadyInstalled) return false;

  const count = Number(data.count) || 0;
  const dismissedAt = Number(data.dismissedAt) || 0;

  if (dismissedAt > 0) {
    const elapsed = Date.now() - dismissedAt;
    const cooldownDays = count >= 3 ? 90 : 14;
    const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
    if (elapsed < cooldownMs) {
      return false;
    }
  }

  return true;
}

export async function promptInstall(userId) {
  if (!deferredPrompt) {
    return { outcome: 'manual_guide' };
  }

  const promptObj = deferredPrompt;
  deferredPrompt = null;
  notifyListeners();

  try {
    if (typeof promptObj.prompt === 'function') {
      await promptObj.prompt();
    }
    const choiceResult = await promptObj.userChoice;
    if (choiceResult && choiceResult.outcome === 'accepted') {
      markAppAsInstalled(userId);
      return { outcome: 'accepted' };
    }
    return { outcome: 'dismissed' };
  } catch (err) {
    console.warn('promptInstall failed:', err);
    return { outcome: 'dismissed' };
  }
}

export function dismissInstallPrompt(userId) {
  const data = getPromptData(userId);
  data.count = (Number(data.count) || 0) + 1;
  data.dismissedAt = Date.now();
  savePromptData(userId, data);
  notifyListeners();
  return data;
}

export function recordInstallPromptImpression(userId) {
  const data = getPromptData(userId);
  data.impressions = (Number(data.impressions) || 0) + 1;
  savePromptData(userId, data);
  return data;
}

export function markAppAsInstalled(userId) {
  const uid = resolveUserId(userId);
  const data = getPromptData(uid);
  data.alreadyInstalled = true;
  data.installedAt = Date.now();
  savePromptData(uid, data);
  if (uid !== 'guest') {
    const guestData = getPromptData('guest');
    guestData.alreadyInstalled = true;
    guestData.installedAt = Date.now();
    savePromptData('guest', guestData);
  }
  try {
    localStorage.setItem(HAS_USED_APP_KEY, 'true');
  } catch {}
  notifyListeners();
  return data;
}

export function markAppUsed() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(HAS_USED_APP_KEY, 'true');
    }
  } catch {}
  notifyListeners();
}

export function hasUsedApp() {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(HAS_USED_APP_KEY) === 'true';
  } catch {
    return false;
  }
}

export function detectInAppBrowser() {
  if (typeof window === 'undefined' || !window.navigator) return false;
  const ua = window.navigator.userAgent || '';
  return /FBAN|FBAV|FB_IAB|FB4A|Instagram|musical_ly|TikTok|BytedanceWebview|Zalo|Messenger/i.test(ua);
}

export function subscribeInstallState(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Helper hỗ trợ test suite
export function _setDeferredPromptForTesting(prompt) {
  deferredPrompt = prompt;
  notifyListeners();
}

export function _resetStateForTesting() {
  deferredPrompt = null;
  listeners.clear();
}
