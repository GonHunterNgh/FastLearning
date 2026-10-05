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

  // 5. Send subscription to Backend
  const subJson = subscription.toJSON();
  const token = getAuthToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const saveRes = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      endpoint: subJson.endpoint,
      keys: subJson.keys,
    }),
  });

  if (!saveRes.ok) {
    throw new Error('Đăng ký subscription với máy chủ thất bại.');
  }

  return true;
}
