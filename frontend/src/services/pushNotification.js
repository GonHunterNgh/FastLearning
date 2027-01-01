// Web Push Notification Helper for iOS 16.4+, Android & Desktop Browsers
import { getAuthToken, getCurrentUser } from './auth.js';

const PUSH_OWNER_KEY = 'quizfast_push_owner_v1';

function getStoredPushOwner() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PUSH_OWNER_KEY) : null;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setStoredPushOwner(userId, endpoint) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!userId && !endpoint) {
      localStorage.removeItem(PUSH_OWNER_KEY);
      return;
    }
    localStorage.setItem(
      PUSH_OWNER_KEY,
      JSON.stringify({
        userId: userId !== null && userId !== undefined ? String(userId) : '',
        endpoint: endpoint || '',
      })
    );
  } catch {}
}

function clearStoredPushOwner() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(PUSH_OWNER_KEY);
  } catch {}
}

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

  // Chụp thông tin phiên tại thời điểm bắt đầu để chặn ghi chéo khi đổi tài khoản giữa các await (Ticket 04)
  const startToken = getAuthToken();
  const startUserId = String(getCurrentUser()?.id ?? '');
  const isSamePushSession = () => {
    const nowToken = getAuthToken();
    const nowUserId = String(getCurrentUser()?.id ?? '');
    if (startUserId && nowUserId && nowUserId !== startUserId) return false;
    if (startToken && nowToken !== startToken) return false;
    if (!startToken && nowToken) return false;
    return true;
  };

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

  // 4. Subscribe to PushManager — tự huỷ sub cũ nếu server đổi VAPID key hoặc khác owner marker
  let subscription = await registration.pushManager.getSubscription();
  const existingKey = subscription?.options?.applicationServerKey
    ? new Uint8Array(subscription.options.applicationServerKey)
    : null;
  const storedOwner = getStoredPushOwner();
  const ownerMismatch = Boolean(
    subscription &&
      startUserId &&
      storedOwner &&
      storedOwner.userId &&
      String(storedOwner.userId) !== startUserId
  );
  if (subscription && (!bytesEqual(existingKey, convertedVapidKey) || ownerMismatch)) {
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

  if (!isSamePushSession()) {
    return false;
  }

  // 5. Send subscription to Backend with retry/backoff + 409 conflict rotation
  const headers = { 'Content-Type': 'application/json' };
  if (startToken) {
    headers['Authorization'] = `Bearer ${startToken}`;
  }

  let saveRes = null;
  let retries = 2;
  let rotatedOnConflict = false;
  while (retries >= 0) {
    if (!isSamePushSession()) return false;
    const subJson = subscription.toJSON();
    const payload = JSON.stringify({
      endpoint: subJson.endpoint,
      keys: subJson.keys,
    });
    try {
      saveRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers,
        body: payload,
      });
      if (saveRes && saveRes.status === 409 && !rotatedOnConflict) {
        rotatedOnConflict = true;
        try {
          await subscription.unsubscribe();
        } catch {}
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey,
        });
        continue;
      }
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

  setStoredPushOwner(startUserId, subscription.toJSON().endpoint);
  return true;
}

export async function ensurePushSubscription(userId) {
  if (!isPushNotificationSupported()) return null;
  if (getNotificationPermissionState() !== 'granted') return null;

  const startToken = getAuthToken();
  if (!startToken) return null;
  const startUserId = String(userId ?? getCurrentUser()?.id ?? '');
  const isSamePushSession = () => {
    const nowToken = getAuthToken();
    const nowUserId = String(getCurrentUser()?.id ?? '');
    if (startUserId && nowUserId && nowUserId !== startUserId) return false;
    if (startToken && nowToken !== startToken) return false;
    if (!startToken && nowToken) return false;
    return true;
  };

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
    const storedOwner = getStoredPushOwner();
    const ownerMismatch = Boolean(
      subscription &&
        startUserId &&
        storedOwner &&
        storedOwner.userId &&
        String(storedOwner.userId) !== startUserId
    );
    if (subscription && (!bytesEqual(existingKey, convertedVapidKey) || ownerMismatch)) {
      try { await subscription.unsubscribe(); } catch {}
      subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedVapidKey,
      });
    }

    if (!isSamePushSession()) return null;

    const headers = { 'Content-Type': 'application/json' };
    if (startToken) headers['Authorization'] = `Bearer ${startToken}`;

    let resSave = null;
    let saveRetries = 2;
    let rotatedOnConflict = false;
    while (saveRetries >= 0) {
      if (!isSamePushSession()) return null;
      const subJson = subscription.toJSON();
      const subPayload = JSON.stringify({
        endpoint: subJson.endpoint,
        keys: subJson.keys,
      });
      try {
        resSave = await fetch('/api/push/subscribe', {
          method: 'POST',
          headers,
          body: subPayload,
        });
        if (resSave && resSave.status === 409 && !rotatedOnConflict) {
          rotatedOnConflict = true;
          try { await subscription.unsubscribe(); } catch {}
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: convertedVapidKey,
          });
          continue;
        }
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

    setStoredPushOwner(startUserId, subscription.toJSON().endpoint);
    return subscription;
  } catch (err) {
    console.warn('ensurePushSubscription failed:', err);
    return null;
  }
}

export async function detachPushSubscriptionOnLogout({ token, userId, timeoutMs = 1500 } = {}) {
  // Ticket 04: Dùng đúng token/userId đã chụp trước khi xóa phiên; tuyệt đối không lưu lại token cũ để retry.
  const capturedToken = token || '';
  const storedOwner = getStoredPushOwner();
  if (
    storedOwner &&
    storedOwner.userId &&
    userId !== undefined &&
    userId !== null &&
    String(storedOwner.userId) !== String(userId)
  ) {
    return { detached: false, reason: 'owner_mismatch', serverDetached: false, browserUnsubscribed: false };
  }
  clearStoredPushOwner();

  if (!isPushNotificationSupported()) {
    return { detached: false, reason: 'unsupported', serverDetached: false, browserUnsubscribed: false };
  }

  const work = (async () => {
    let subscription = null;
    try {
      const registration = await navigator.serviceWorker.ready;
      subscription = await registration.pushManager.getSubscription();
    } catch {
      return { detached: false, reason: 'sw_unavailable', serverDetached: false, browserUnsubscribed: false };
    }

    if (!subscription) {
      return { detached: true, reason: 'no_subscription', serverDetached: false, browserUnsubscribed: true };
    }

    const subJson = subscription.toJSON?.() || null;
    const endpoint = subJson?.endpoint || subscription.endpoint || '';
    const authKey = subJson?.keys?.auth || '';
    let serverDetached = false;
    let browserUnsubscribed = false;

    if (capturedToken && endpoint) {
      try {
        const res = await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${capturedToken}`,
          },
          body: JSON.stringify(authKey ? { endpoint, auth: authKey } : { endpoint }),
        });
        if (res && res.ok) {
          serverDetached = true;
        }
      } catch {
        serverDetached = false;
      }
    }

    try {
      browserUnsubscribed = Boolean(await subscription.unsubscribe());
    } catch {
      browserUnsubscribed = false;
    }

    const detached = Boolean(serverDetached || browserUnsubscribed);
    return {
      detached,
      reason: detached ? 'ok' : 'detach_failed',
      serverDetached,
      browserUnsubscribed,
    };
  })();

  if (!timeoutMs || timeoutMs <= 0) return work;
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(
      () => resolve({ detached: false, reason: 'timeout', serverDetached: false, browserUnsubscribed: false }),
      timeoutMs
    );
  });
  try {
    return await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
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
