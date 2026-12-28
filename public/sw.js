/* SHIMOGY Investment Group Ltd — Service Worker (Offline App Shell + Real-Time Push & Loan Alerts) */
'use strict';

var APP_VERSION = '4.0.0';
var CACHE_VERSION = 'shimogy-pwa-v19';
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
  './admin.html',
  './privacy.html',
  './terms.html',
  './refund.html',
  './cookies.html',
  './css/style.css?v=20261228e',
  './js/firebase-bridge.js?v=20261214a',
  './js/supabase-bridge.js?v=20261228a',
  './js/standalone-db.js?v=20261228a',
  './js/chart.umd.min.js',
  './js/jspdf.umd.min.js',
  './js/xlsx.full.min.js?v=20261214a',
  './js/site.js?v=20261228a',
  './js/pwa.js?v=20261228a',
  './js/dashboard.js?v=20261228a',
  './js/admin.js?v=20261228a',
  './manifest.webmanifest',
  './pwa-192x192.png?v=3',
  './pwa-512x512.png?v=3',
  './pwa-maskable-512x512.png?v=3',
  './pwa-badge-96x96.png?v=3',
  './apple-touch-icon.png?v=3',
  './assets/shimogy/shimogy_app_logo.jpg',
  './assets/shimogy/airtel-money-logo.svg',
  './assets/shimogy/stanbic-bank-logo.svg'
];

function isValidAssetResponse(pathname, res) {
  if (!res || !res.ok) return false;
  var ct = ((res.headers && res.headers.get('content-type')) || '').toLowerCase();
  var cleanPath = String(pathname || '').split('?')[0].toLowerCase();
  if (/\.m?js$/.test(cleanPath)) {
    return (ct.indexOf('javascript') !== -1 || ct.indexOf('ecmascript') !== -1) && ct.indexOf('text/html') === -1;
  }
  if (/\.css$/.test(cleanPath)) {
    return ct.indexOf('text/css') !== -1 && ct.indexOf('text/html') === -1;
  }
  if (/\.(?:json|webmanifest)$/.test(cleanPath)) {
    return (ct.indexOf('json') !== -1 || ct.indexOf('manifest') !== -1) && ct.indexOf('text/html') === -1;
  }
  if (/\.(?:png|jpe?g|webp|gif|svg|ico)$/.test(cleanPath)) {
    return ct.indexOf('image/') === 0;
  }
  if (cleanPath === '/' || /\.html$/.test(cleanPath)) {
    return ct.indexOf('text/html') !== -1;
  }
  return ct.indexOf('text/html') === -1;
}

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
          var req = new Request(asset, { cache: 'reload' });
          return fetch(req).then(function (res) {
            var assetPath = new URL(asset, self.location.origin).pathname;
            if (isValidAssetResponse(assetPath, res)) {
              return cache.put(req, res.clone());
            }
            return null;
          }).catch(function () {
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
              title: 'SHIMOGY App Update Available (v3.2)',
              message: 'SHIMOGY v3.2 is ready with improved navigation caching and portal stability. Tap Refresh to apply.'
            });
          } catch (_e) {}
        });
      }).catch(function () {});

      var notifyDevice = Promise.resolve();
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && self.registration && typeof self.registration.showNotification === 'function') {
        notifyDevice = self.registration.showNotification('SHIMOGY App Update Ready (v3.2)', {
          body: 'Tap to open SHIMOGY v3.2 with updated portal controls and navigation.',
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

function resolveCachedPageAsset(pathname) {
  var p = String(pathname || '/').replace(/\/+$/, '') || '/';
  if (p === '/' || p === '/index' || p === '/index.html') return './index.html';
  if (/^\/(admin|investments|cycles|savings|loans|consultation|partnership|updates|about|dashboard|privacy|terms|refund|cookies)(?:\.html)?$/i.test(p)) {
    var base = p.replace(/\.html$/i, '').toLowerCase();
    return '.' + base + '.html';
  }
  return '';
}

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

  // Bypass Vite dev server internals & module imports
  if (
    url.pathname.indexOf('/@vite/') === 0 ||
    url.pathname.indexOf('/@fs/') === 0 ||
    url.pathname.indexOf('/@id/') === 0 ||
    url.pathname.indexOf('/node_modules/') === 0 ||
    url.pathname.indexOf('/src/') === 0 ||
    url.searchParams.has('t') ||
    url.searchParams.has('import')
  ) {
    return;
  }

  // Bypass dynamic runtime config & all authenticated API routes (except public site-data & cached media)
  if (
    /\/js\/runtime-config\.js$/i.test(url.pathname) ||
    (url.pathname.indexOf('/api/') === 0 && url.pathname !== '/api/site-data' && url.pathname.indexOf('/api/media/') !== 0)
  ) {
    return;
  }

  // Public site-data feed: network-first with cached fallback when offline
  if (url.pathname === '/api/site-data') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var ct = ((res.headers && res.headers.get('content-type')) || '').toLowerCase();
          if (ct.indexOf('application/json') !== -1) {
            var clone = res.clone();
            caches.open(CACHE_VERSION).then(function (cache) {
              cache.put('./api/site-data-cache', clone).catch(function () {});
            });
          }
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

  // Navigation requests (HTML pages): network-first, falling back strictly to matching page cache (never index.html for subpages)
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') !== -1) {
    var mappedAsset = resolveCachedPageAsset(url.pathname);
    event.respondWith(
      fetch(req).then(function (res) {
        var ct = (res && res.headers && res.headers.get('content-type')) || '';
        if (res && res.ok && ct.indexOf('text/html') !== -1) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(req, copy).catch(function () {});
          });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (cached) {
          if (cached) return cached;
          if (mappedAsset) return caches.match(mappedAsset);
          if (url.pathname === '/' || url.pathname === '/index.html') {
            return caches.match('./index.html');
          }
          return null;
        }).then(function (resolved) {
          if (resolved) return resolved;
          return new Response(
            '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Connection Interrupted | SHIMOGY</title></head><body style="font-family:sans-serif;padding:40px;text-align:center;background:#F8FAFC;color:#0F172A;"><h1>Unable to Load Page</h1><p>Please verify your connection and retry opening this SHIMOGY page.</p><p><button onclick="location.reload()" style="padding:10px 18px;border-radius:8px;border:0;background:#1A237E;color:#fff;cursor:pointer;">Retry</button></p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        });
      })
    );
    return;
  }

  // JS and CSS assets: network-first with strict MIME validation (never cache or return HTML for scripts/styles)
  if (/\.(?:m?js|css)$/i.test(url.pathname)) {
    event.respondWith(
      fetch(req).then(function (res) {
        if (isValidAssetResponse(url.pathname, res)) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(req, copy).catch(function () {});
          });
          return res;
        }
        return caches.match(req).then(function (cached) {
          if (cached && isValidAssetResponse(url.pathname, cached)) {
            return cached;
          }
          return res;
        });
      }).catch(function () {
        return caches.match(req).then(function (cached) {
          if (cached && isValidAssetResponse(url.pathname, cached)) {
            return cached;
          }
          caches.open(CACHE_VERSION).then(function (cache) { cache.delete(req).catch(function () {}); });
          return new Response('', { status: 503, statusText: 'Offline' });
        });
      })
    );
    return;
  }

  // Other static assets (images, manifest): stale-while-revalidate with MIME validation
  event.respondWith(
    caches.match(req).then(function (cached) {
      var validCached = cached && isValidAssetResponse(url.pathname, cached) ? cached : null;
      if (cached && !validCached) {
        caches.open(CACHE_VERSION).then(function (cache) { cache.delete(req).catch(function () {}); });
      }
      var networkPromise = fetch(req).then(function (res) {
        if (isValidAssetResponse(url.pathname, res)) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(req, copy).catch(function () {});
          });
        }
        return res;
      }).catch(function () {
        return validCached;
      });
      return validCached || networkPromise;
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
