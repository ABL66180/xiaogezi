/* 小格子 Service Worker：预缓存应用外壳 + 示例插图，离线可用 */
const VERSION = 'xgz-v3';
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

  // 页面导航：有网先取最新（避免老页面卡在缓存里），断网或超时回退缓存
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const cached = (await cache.match('./index.html')) || (await cache.match('./'));
      try {
        const fresh = await Promise.race([
          fetch(req, { cache: 'no-store' }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
        ]);
        if (fresh && fresh.ok) {
          cache.put('./index.html', fresh.clone()).catch(() => {});
          return fresh;
        }
        return cached || fresh;
      } catch (err) {
        return cached || Response.error();
      }
    })());
    return;
  }

  // 其余同源资源：先用缓存（离线秒开），同时后台悄悄更新
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req);
    const network = fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
      return res;
    }).catch(() => null);
    if (cached) return cached;
    const res = await network;
    return res || Response.error();
  })());
});
