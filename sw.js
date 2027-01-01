/* 小格子 Service Worker：预缓存应用外壳 + 示例插图，离线可用 */
const VERSION = 'xgz-v2';
const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './js/app.js',
  './js/ui.js',
  './js/util.js',
  './js/db.js',
  './js/repo.js',
  './js/img.js',
  './js/zip.js',
  './js/search.js',
  './js/pinyin-data.js',
  './js/backup.js',
  './js/seed.js',
  './js/views/home.js',
  './js/views/search.js',
  './js/views/new-area.js',
  './js/views/area.js',
  './js/views/box.js',
  './js/views/item.js',
  './js/views/me.js',
  './js/views/backup.js',
  './js/views/categories.js',
  './js/views/share.js',
  './seed/seed.json',
  './seed/wardrobe.jpg',
  './seed/wardrobe-drawer.jpg',
  './seed/fridge.jpg',
  './seed/desk.jpg',
  './seed/desk-drawer.jpg'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      caches.match('./index.html').then((cached) => {
        const fresh = fetch(req).then((res) => {
          if (res && res.ok) caches.open(VERSION).then((c) => c.put('./index.html', res.clone()));
          return res;
        }).catch(() => cached);
        return cached || fresh;
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      });
    })
  );
});
