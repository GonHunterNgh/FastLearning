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

export function sendLocalNotification(title, options = {}) {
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

export function sendDailyDueReminder(dueCount, topSetTitle = '') {
  if (dueCount <= 0) return;
  const now = new Date();
  const daySeed = now.getDate() + now.getMonth() * 31;
  const titles = [
    '🔥 QuizFast: Đã đến giờ ôn từ vựng hôm nay!',
    '⏰ QuizFast: Dành 3 phút giữ chuỗi Streak nào!',
    '🌟 QuizFast: Từ vựng hôm nay đã sẵn sàng!',
  ];
  const setHint = topSetTitle ? ` (ưu tiên bộ "${topSetTitle}")` : '';
  sendLocalNotification(titles[daySeed % titles.length], {
    body: `Hôm nay bạn có ${dueCount} từ vựng cần ôn tập${setHint} để nhớ sâu dài hạn. Nhấp để vào học ngay!`,
    tag: `quizfast-daily-due-${now.toISOString().slice(0, 10)}`,
  });
}
