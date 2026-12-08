'use strict';

const CACHE_NAME = 'befit-shell-v28';

const APP_SHELL = [
  './index.html',
  './privacy.html',
  './manifest.webmanifest?v=19',
  './assets/css/style.css?v=25',
  './assets/css/theme.css?v=28',
  './assets/js/theme.js?v=28',
  './assets/vendor/bootstrap/css/bootstrap.min.css?v=20',
  './assets/vendor/jquery/jquery.min.js?v=20',
  './assets/vendor/bootstrap/js/bootstrap.bundle.min.js?v=20',
  './assets/js/config.js?v=28',
  './assets/js/i18n.js?v=28',
  './assets/js/api.js?v=28',
  './assets/js/push.js?v=28',
  './assets/js/api.js?v=28',
  './assets/js/push.js?v=28',
  './assets/js/app.js?v=28',
  './assets/img/logo1.png?v=19',
  './assets/img/icon-192.png?v=19',
  './assets/img/icon-512.png?v=19'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL))
  );

  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key.startsWith('befit-shell-') && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    )
  );

  self.clients.claim();
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Never cache API responses. Bookings, capacity, payments and auth must stay live.
  if (url.pathname.includes('/api/v1/')) {
    return;
  }

  // Let the browser/CDN handle third-party resources.
  if (url.origin !== self.location.origin) {
    return;
  }

  // HTML/navigation: network first so deployments are picked up immediately.
  if (request.mode === 'navigate') {
    const navigationCacheKey = url.pathname.endsWith('/privacy.html')
      ? './privacy.html'
      : './index.html';

    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then(response => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => {
              cache.put(navigationCacheKey, clone);
            });
          }

          return response;
        })
        .catch(() => caches.match(navigationCacheKey))
    );

    return;
  }

  // Versioned/static same-origin assets: cache first.
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) {
        return cached;
      }

      return fetch(request).then(response => {
        if (!response || !response.ok) {
          return response;
        }

        const clone = response.clone();

        caches.open(CACHE_NAME).then(cache => {
          cache.put(request, clone);
        });

        return response;
      });
    })
  );
});

self.addEventListener('push', event => {
  let payload = {};

  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    payload = {};
  }

  if (!payload || typeof payload !== 'object') {
    payload = {};
  }

  const options = {
    body: payload.language === 'en'
      ? 'You have a new notification. Open BE-FIT to view it.'
      : 'Έχεις μια νέα ειδοποίηση. Άνοιξε το BE-FIT για να τη δεις.',
    icon: './assets/img/icon-192.png?v=19',
    badge: './assets/img/icon-192.png?v=19',
    tag: payload.notification_id
      ? 'befit-notification-' + payload.notification_id
      : 'befit-notification',
    renotify: false,
    data: {
      route: '#/notifications'
    }
  };

  event.waitUntil(
    self.registration.showNotification(
      'BE-FIT Training Center',
      options
    )
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();

  const targetUrl = new URL(
    './index.html#/notifications',
    self.registration.scope
  ).href;

  event.waitUntil(
    self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    }).then(async clients => {
      for (const client of clients) {
        const url = new URL(client.url);

        if (
          url.origin === self.location.origin &&
          client.url.startsWith(self.registration.scope) &&
          !url.pathname.endsWith('/privacy.html')
        ) {
          const navigated = await client.navigate(targetUrl);

          if (navigated) {
            return navigated.focus();
          }
        }
      }

      return self.clients.openWindow(targetUrl);
    })
  );
});
