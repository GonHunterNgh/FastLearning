// QuizFast Service Worker for Offline PWA Caching & Web Push Notifications
const VERSION_MATCH = /[?&]v=([^&]+)/.exec(self.location ? self.location.search : '');
const BUILD_VERSION = VERSION_MATCH ? VERSION_MATCH[1] : 'dev';
const CACHE_NAME = `quizfast-${BUILD_VERSION}`;
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
];

// Install: Pre-cache static shell assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
      .catch((err) => {
        console.warn('[SW] Pre-caching warning:', err);
        return self.skipWaiting();
      })
  );
});

const PRESERVED_CACHES = new Set([
  'transformers-cache',
  'kokoro-voices',
  'kokoro-chunks-temp',
]);

// Activate: Clean up old versions and claim clients (giữ nguyên model AI & giọng đọc local qua các bản deploy mới)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames.map((name) => {
            if (name !== CACHE_NAME && !PRESERVED_CACHES.has(name)) {
              return caches.delete(name);
            }
            return null;
          })
        );
      })
      .then(() => self.clients.claim())
  );
});

const STATIC_SHELL_FILES = new Set([
  '/manifest.json',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/og-cover.png',
]);

function isImmutableStaticAsset(url) {
  const pathname = url.pathname || '';
  if (pathname.startsWith('/assets/')) return true;
  if (pathname.startsWith('/fonts/')) return true;
  if (pathname.startsWith('/audio/')) return true;
  if (pathname.startsWith('/voices/')) return true;
  if (STATIC_SHELL_FILES.has(pathname)) return true;
  return false;
}

// Fetch: chỉ xử lý same-origin; network-first cho navigation/HTML, cache-first nghiêm ngặt cho /assets/ & static bất biến, KHÔNG BAO GIỜ cache /api/* hay 3rd-party
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (event.request.method !== 'GET') {
    return;
  }

  // Tuyệt đối không can thiệp hay cache tài nguyên cross-origin (Google GSI, Wiktionary, HuggingFace...)
  if (self.location && url.origin !== self.location.origin) {
    return;
  }

  // Không bao giờ cache API (âm thanh, sync, auth...) — trả quyền xử lý cho trình duyệt
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  const isNavigation =
    event.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html');

  if (isNavigation) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match(event.request).then((cached) => cached || caches.match('/index.html'))
        )
    );
    return;
  }

  // Chỉ áp dụng cache-first cho hashed /assets/ và file tĩnh bất biến cùng origin; không can thiệp route động
  if (!isImmutableStaticAsset(url)) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      // Chỉ cho phép khớp precache pathname khi không có query string và thuộc STATIC_SHELL_FILES
      const shellMatchPromise = (!url.search && STATIC_SHELL_FILES.has(url.pathname))
        ? caches.match(url.pathname)
        : Promise.resolve(null);

      return shellMatchPromise.then((shellCached) => {
        if (shellCached) {
          return shellCached;
        }
        return fetch(event.request).then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            (!networkResponse.type || networkResponse.type === 'basic')
          ) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        });
      });
    })
  );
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
    icon: data.icon || '/favicon.svg',
    badge: data.badge || '/favicon.svg',
    tag: data.tag || 'quizfast-reminder',
    renotify: true,
    data: {
      url: data.url || (data.setId ? `/?open_set=${encodeURIComponent(data.setId)}` : '/'),
      setId: data.setId || data.set_id || null,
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

  const notifData = event.notification.data || {};
  let targetUrl = notifData.url || '/';
  let setId = notifData.setId || notifData.set_id || null;

  if (!setId && targetUrl.includes('open_set=')) {
    try {
      const parsedUrl = new URL(targetUrl, self.location.origin);
      setId = parsedUrl.searchParams.get('open_set');
    } catch (_) {}
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      // 1. Nếu đã có tab đang mở: focus và chuyển hướng / phát postMessage
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          if (setId && 'postMessage' in client) {
            client.postMessage({ type: 'NOTIFICATION_OPEN_SET', setId, url: targetUrl });
          }
          if ('navigate' in client && targetUrl !== '/') {
            return client.navigate(targetUrl);
          }
          return;
        }
      }
      // 2. Nếu chưa có tab nào, mở cửa sổ mới
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
