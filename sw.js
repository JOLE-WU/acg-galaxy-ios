/* Service Worker - 基础缓存 */
const CACHE = 'acg-galaxy-v1';
const ASSETS = [
  './', './index.html', './manifest.json', './icon.svg',
  './css/style.css', './js/api.js', './js/store.js', './js/app.js', './hls.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (e.request.url.includes('graphql.anilist.co') || e.request.url.includes('youtube') || e.request.url.includes('anilist.co/file') || e.request.url.includes('.m3u8')) return;
  e.respondWith(
    caches.match(e.request).then(cached => cached || fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => cached))
  );
});
