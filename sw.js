/* Laya service worker.
   Network-first: when online the phone always gets the newest files from GitHub Pages,
   so an update shows on the next open with no extra steps. The cache is only a fallback
   for opening the app offline. Bump VERSION on every release. */
const VERSION = 'laya-v1.2.0';
const FILES = ['./', 'index.html', 'css/style.css', 'js/engine.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'sounds/metro.wav', 'sounds/metro-accent.wav', 'sounds/woodblock.wav', 'sounds/tabla.wav', 'sounds/tabla-accent.wav',
  'sounds/snap.wav', 'sounds/tap.wav', 'sounds/tick.wav', 'sounds/cowbell.wav', 'sounds/bell-real.wav'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
