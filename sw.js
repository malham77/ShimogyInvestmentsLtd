/* SHIMOGY Investment Group Ltd — Service Worker (Offline App Shell + Real-Time Push & Loan Alerts) */
'use strict';

var APP_VERSION = '3.0.1';
var CACHE_VERSION = 'shimogy-pwa-v4';
var SHELL_ASSETS = [
  './',
  './index.html',
  './investments.html',
  './cycles.html',
  './savings.html',
  './loans.html',
  './consultation.html',
  './partnership.html',
  './updates.html',
  './about.html',
  './dashboard.html',
  './css/style.css',
  './js/supabase-bridge.js',
  './js/standalone-db.js',
  './js/chart.umd.min.js',
  './js/site.js',
  './js/pwa.js',
  './js/dashboard.js',
  './manifest.webmanifest',
  './pwa-192x192.png?v=3',
  './pwa-512x512.png?v=3',
  './pwa-maskable-512x512.png?v=3',
  './pwa-badge-96x96.png?v=3',
  './apple-touch-icon.png?v=3',
  './assets/shimogy/shimogy_app_logo.jpg'
];

self.addEventListener('message', function (event) {
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      return Promise.allSettled(
        SHELL_ASSETS.map(function (asset) {
          return cache.add(new Request(asset, { cache: 'reload' })).catch(function () {
            return null;
          });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  var hadPreviousCache = false;
  event.waitUntil(
    caches.keys().then(function (keys) {
      var staleKeys = keys.filter(function (k) {
        return k !== CACHE_VERSION;
      });
      hadPreviousCache = staleKeys.length > 0;
      return Promise.all(
        staleKeys.map(function (k) {
          return caches.delete(k);
        })
      );
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      if (!hadPreviousCache) return undefined;
      var notifyClients = self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
        clients.forEach(function (client) {
          try {
            client.postMessage({
              type: 'SHIMOGY_APP_UPDATED',
              version: APP_VERSION,
              title: 'SHIMOGY App Update Available (v3.0)',
              message: 'SHIMOGY v3.0 is ready with our updated SIG logo, organized portal graphs, and new service controls. Tap Refresh to apply.'
            });
          } catch (_e) {}
        });
      }).catch(function () {});

      var notifyDevice = Promise.resolve();
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && self.registration && typeof self.registration.showNotification === 'function') {
        notifyDevice = self.registration.showNotification('SHIMOGY App Update Ready (v3.0)', {
          body: 'Tap to open SHIMOGY v3.0 with the updated SIG logo and enhanced Client Portal tools.',
          icon: './assets/shimogy/shimogy_app_logo.jpg',
          badge: './pwa-badge-96x96.png?v=3',
          tag: 'shimogy-app-update-v3',
          renotify: true,
          vibrate: [140, 70, 140],
          data: { url: './index.html?updated=3' }
        }).catch(function () {});
      }
      return Promise.all([notifyClients, notifyDevice]);
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (_e) {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never intercept or cache cross-origin Supabase/Firebase auth & API traffic
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache private member/admin API responses
  if (url.pathname.indexOf('/api/member/') === 0 || url.pathname.indexOf('/api/admin/') === 0 || url.pathname.indexOf('/api/pwa/') === 0) {
    return;
  }

  // Public site-data feed: network-first with cached fallback when offline
  if (url.pathname === '/api/site-data') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var clone = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put('./api/site-data-cache', clone).catch(function () {});
          });
        }
        return res;
      }).catch(function () {
        return caches.match('./api/site-data-cache').then(function (cached) {
          return cached || new Response(JSON.stringify({ settings: {}, heroSlides: [], testimonials: [], plans: [], publicCycles: [], updates: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        });
      })
    );
    return;
  }

  // Navigation requests (HTML pages): network-first, falling back to cache
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') !== -1) {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(req, copy).catch(function () {});
          });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (cached) {
          return cached || caches.match('./index.html');
        });
      })
    );
    return;
  }

  // Static assets (CSS, JS, images, manifest): stale-while-revalidate
  event.respondWith(
    caches.match(req).then(function (cached) {
      var networkPromise = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(req, copy).catch(function () {});
          });
        }
        return res;
      }).catch(function () {
        return cached;
      });
      return cached || networkPromise;
    })
  );
});

self.addEventListener('push', function (event) {
  var payload = {
    title: 'SHIMOGY Investment Group',
    body: 'You have a new SHIMOGY update or account reminder.',
    url: './dashboard.html',
    tag: 'shimogy-push',
    icon: './assets/shimogy/shimogy_app_logo.jpg',
    badge: './pwa-badge-96x96.png?v=3',
    image: ''
  };

  if (event.data) {
    try {
      var parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = Object.assign(payload, parsed);
      }
    } catch (_e) {
      try {
        var txt = event.data.text();
        if (txt) payload.body = txt;
      } catch (_err) {}
    }
  }

  var notifOptions = {
    body: payload.body,
    icon: './assets/shimogy/shimogy_app_logo.jpg',
    badge: './pwa-badge-96x96.png?v=3',
    tag: payload.tag || 'shimogy-push',
    renotify: true,
    vibrate: [180, 90, 180],
    data: { url: payload.url || './index.html' }
  };
  if (payload.image && typeof payload.image === 'string') {
    notifOptions.image = payload.image;
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, notifOptions)
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var rawUrl = (event.notification && event.notification.data && event.notification.data.url) || './index.html';
  var fallbackUrl = new URL('./index.html', self.registration.scope || self.location.origin).href;
  var targetUrl = fallbackUrl;
  try {
    var parsed = new URL(String(rawUrl || './index.html'), self.registration.scope || self.location.origin);
    if (parsed.origin === self.location.origin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
      targetUrl = parsed.href;
    }
  } catch (_e) {
    targetUrl = fallbackUrl;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client.url === targetUrl && 'focus' in client) {
          return client.focus();
        }
      }
      for (var j = 0; j < clientList.length; j++) {
        var c = clientList[j];
        if ('navigate' in c && 'focus' in c) {
          return c.navigate(targetUrl).then(function (focused) {
            return focused ? focused.focus() : undefined;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
