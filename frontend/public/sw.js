// QuizFast Service Worker for Web Push Notifications & Background Reminder
const CACHE_NAME = 'quizfast-cache-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Listen to incoming push events from server (Apple APNs / Google FCM)
self.addEventListener('push', (event) => {
  let data = {
    title: 'QuizFast Nhắc Học',
    body: 'Đã đến giờ ôn tập từ vựng hôm nay!',
    url: '/',
    tag: 'quizfast-notif',
  };

  if (event.data) {
    try {
      data = { ...data, ...event.data.json() };
    } catch (e) {
      data.body = event.data.text();
    }
  }

  const options = {
    body: data.body,
    icon: data.icon || '/favicon.ico',
    badge: data.badge || '/favicon.ico',
    tag: data.tag || 'quizfast-reminder',
    renotify: true,
    data: {
      url: data.url || '/',
    },
    actions: [
      { action: 'open_app', title: '🚀 Vào học ngay' },
    ],
  };

  event.waitUntil(
    self.registration.showNotification(data.title, options)
  );
});

// Handle notification tap / click
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
