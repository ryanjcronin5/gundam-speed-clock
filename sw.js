// Offline cache. Bump VERSION whenever you change any app file so phones pick up the update.
//
// Update flow: a phone that already has the app downloads the new version in the background
// and holds it as "waiting". The app shows an "Update ready" banner on the setup screen
// (never during a game). Tapping it switches over straight away. Otherwise the new
// version takes over the next time the app is fully closed and reopened.
const VERSION = 'v6';
const CACHE = `speed-clock-${VERSION}`;
const FILES = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', event => {
  // cache: 'reload' skips the browser's HTTP cache, so a fresh deploy never gets
  // saved with stale copies of files fetched a few minutes earlier.
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(FILES.map(url => new Request(url, { cache: 'reload' }))))
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('speed-clock-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache first (only from this version's cache), fall back to the network.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(cache =>
      cache.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => cache.match('./index.html')))
    )
  );
});
