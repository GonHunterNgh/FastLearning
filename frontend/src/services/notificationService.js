export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestNotificationPermission() {
  if (!isNotificationSupported()) return false;
  try {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      sendLocalNotification('🎯 QuizFast: Thông báo đã kích hoạt!', {
        body: 'Bạn sẽ nhận được thông báo nhắc nhở ôn luyện từ vựng mỗi ngày.',
        icon: '/icon-192.png',
      });
      return true;
    }
    return false;
  } catch (e) {
    console.error('Notification permission error:', e);
    return false;
  }
}

function sendLocalNotification(title, options = {}) {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return;
  }
  try {
    new Notification(title, {
      icon: '/icon-192.png',
      badge: '/favicon.svg',
      ...options,
    });
  } catch (e) {
    console.error('Failed to trigger notification:', e);
  }
}
