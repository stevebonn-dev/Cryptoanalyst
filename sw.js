// sw.js - Crypto Intelligence Dashboard service worker
// 1) Lets iPad/iPhone home-screen apps show alert notifications (index.html falls back to
//    registration.showNotification when `new Notification()` is not supported, as on iOS).
// 2) Caches the app shell so the dashboard opens offline; market data is always fetched live.
const V = 'cid-v6-2';
const SHELL = ['./', 'index.html', 'markets.js?v=6.2', 'engine.js?v=6.2', 'ui.js?v=6.2', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => null)))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== V).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;      // Binance & other APIs: untouched
  if (url.pathname.includes('/data/') || url.pathname.endsWith('config.json')) return; // server state: always live
  // Network first (so a new deploy shows immediately), cache as offline fallback.
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(V).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
