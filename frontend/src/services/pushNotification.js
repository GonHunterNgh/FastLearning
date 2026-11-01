// Web Push Notification Helper for iOS 16.4+, Android & Desktop Browsers
import { getAuthToken } from './auth.js';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export async function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const buildId = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev';
    const registration = await navigator.serviceWorker.register(`/sw.js?v=${buildId}`, { scope: '/' });
    return registration;
  } catch (err) {
    console.warn('Service Worker registration failed:', err);
    return null;
  }
}

export function isPushNotificationSupported() {
  if (typeof window === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function getNotificationPermissionState() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestAndSubscribePush() {
  if (!isPushNotificationSupported()) {
    throw new Error('Trình duyệt hoặc thiết bị chưa hỗ trợ thông báo đẩy trực tiếp (Trên iPhone hãy bấm Chia sẻ > Thêm vào màn hình chính).');
  }

  // 1. Request user permission
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Bạn đã từ chối nhận thông báo. Hãy cho phép quyền thông báo trong cài đặt trình duyệt.');
  }

  // 2. Ensure Service Worker is ready
  const registration = await navigator.serviceWorker.ready;

  // 3. Fetch VAPID Public Key from backend
  const res = await fetch('/api/push/public-key');
  if (!res.ok) {
    throw new Error('Không thể lấy VAPID Public Key từ máy chủ.');
  }
  const { publicKey } = await res.json();
  const convertedVapidKey = urlBase64ToUint8Array(publicKey);

  // 4. Subscribe to PushManager — tự huỷ sub cũ nếu server đổi VAPID key
  // (không thì push ký key mới gửi tới endpoint key cũ sẽ fail im lặng)
  let subscription = await registration.pushManager.getSubscription();
  const existingKey = subscription?.options?.applicationServerKey
    ? new Uint8Array(subscription.options.applicationServerKey)
    : null;
  if (subscription && !bytesEqual(existingKey, convertedVapidKey)) {
    try {
      await subscription.unsubscribe();
    } catch (e) {
      console.warn('Unsubscribe stale push subscription failed:', e);
    }
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: convertedVapidKey,
    });
  }

  // 5. Send subscription to Backend with retry/backoff
  const subJson = subscription.toJSON();
  const token = getAuthToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const payload = JSON.stringify({
    endpoint: subJson.endpoint,
    keys: subJson.keys,
  });

  let saveRes = null;
  let retries = 2;
  while (retries >= 0) {
    try {
      saveRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers,
        body: payload,
      });
      if (saveRes && saveRes.ok) break;
    } catch (e) {
      if (retries === 0) throw e;
    }
    retries--;
    if (retries >= 0) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  if (!saveRes || !saveRes.ok) {
    throw new Error('Đăng ký subscription với máy chủ thất bại.');
  }

  return true;
}

export async function ensurePushSubscription(userId) {
  if (!isPushNotificationSupported()) return null;
  if (getNotificationPermissionState() !== 'granted') return null;

  try {
    const registration = await navigator.serviceWorker.ready;
    const res = await fetch('/api/push/public-key');
    if (!res.ok) return null;
    const { publicKey } = await res.json();
    const convertedVapidKey = urlBase64ToUint8Array(publicKey);

    let subscription = await registration.pushManager.getSubscription();
    const existingKey = subscription?.options?.applicationServerKey
      ? new Uint8Array(subscription.options.applicationServerKey)
      : null;
    if (subscription && !bytesEqual(existingKey, convertedVapidKey)) {
      try { await subscription.unsubscribe(); } catch {}
      subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedVapidKey,
      });
    }

    const subJson = subscription.toJSON();
    const token = getAuthToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const subPayload = JSON.stringify({
      endpoint: subJson.endpoint,
      keys: subJson.keys,
    });

    let resSave = null;
    let saveRetries = 2;
    while (saveRetries >= 0) {
      try {
        resSave = await fetch('/api/push/subscribe', {
          method: 'POST',
          headers,
          body: subPayload,
        });
        if (resSave && resSave.ok) break;
      } catch (e) {
        if (saveRetries === 0) break;
      }
      saveRetries--;
      if (saveRetries >= 0) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    if (!resSave || !resSave.ok) {
      console.warn('ensurePushSubscription server subscription rejected');
      return null;
    }

    return subscription;
  } catch (err) {
    console.warn('ensurePushSubscription failed:', err);
    return null;
  }
}

export function isIOSDevice() {
  if (typeof window === 'undefined' || !window.navigator) return false;
  const ua = window.navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 13+ giả lập Safari macOS (MacIntel) kèm màn hình cảm ứng:
  if (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

// Chỉ điện thoại/tablet mới cần popup nhắc học (desktop web push ít giá trị, gây phiền).
export function isMobileDevice() {
  if (typeof window === 'undefined' || !window.navigator) return false;
  const ua = window.navigator.userAgent || '';
  if (/Mobi|Android|iPhone|iPad|iPod/i.test(ua)) return true;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && window.innerWidth <= 768) return true;
  } catch {}
  return false;
}

export function isRunningAsInstalledApp() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.navigator && window.navigator.standalone === true) return true;
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
  } catch {}
  return false;
}

// iPhone mở trong tab Safari (chưa Thêm vào MH chính) thì push không chạy được
// -> wizard chỉ hướng dẫn cài app + 1 lưu ý, không cho bật.
export function needsPwaInstallGuide() {
  if (typeof window === 'undefined') return false;
  if (!isPushNotificationSupported()) return true;
  return isIOSDevice() && !isRunningAsInstalledApp();
}

const ONBOARD_KEY_PREFIX = 'quizfast_push_onboard_v1__';

export function hasCompletedPushOnboarding(userId) {
  try {
    const uid = userId || 'guest';
    return localStorage.getItem(ONBOARD_KEY_PREFIX + uid) === '1';
  } catch {
    return true;
  }
}

export function markPushOnboardingDone(userId) {
  try {
    const uid = userId || 'guest';
    localStorage.setItem(ONBOARD_KEY_PREFIX + uid, '1');
  } catch {}
}
