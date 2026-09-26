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
        icon: '/favicon.ico',
      });
      return true;
    }
    return false;
  } catch (e) {
    console.error('Notification permission error:', e);
    return false;
  }
}

export function sendLocalNotification(title, options = {}) {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return;
  }
  try {
    new Notification(title, {
      icon: '/favicon.ico',
      badge: '/favicon.ico',
      ...options,
    });
  } catch (e) {
    console.error('Failed to trigger notification:', e);
  }
}

export function sendDailyDueReminder(dueCount) {
  if (dueCount <= 0) return;
  sendLocalNotification('🔥 QuizFast: Đã đến giờ ôn từ vựng!', {
    body: `Hôm nay bạn có ${dueCount} từ vựng cần ôn tập để củng cố trí nhớ dài hạn. Nhấp để học ngay!`,
    tag: 'quizfast-daily-due',
  });
}
