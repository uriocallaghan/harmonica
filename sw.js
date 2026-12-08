// Offline-first: every file the instrument needs is cached when the worker
// installs and is then served from the cache at once, so the instrument and
// its sound engine never wait for the network. Each response also refreshes
// its cache entry in the background, and a new worker (a new CACHE name)
// re-downloads everything together; the page reloads into it when idle.
const CACHE = 'harmonica-v8';
const FILES = [
  './', './index.html', './style.css', './app.js', './reed-processor.js', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('harmonica-') && key !== CACHE).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (event.request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const navigate = event.request.mode === 'navigate';
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = navigate ? './index.html' : event.request;
    const cached = await cache.match(key, { ignoreSearch: navigate });
    const refresh = fetch(event.request, { cache: 'no-cache' }).then(async response => {
      if (response.ok) {
        try {
          await cache.put(key, response.clone());
        } catch (error) {
          console.error('Unable to update offline cache:', error);
        }
      }
      return response;
    });
    if (cached) {
      event.waitUntil(refresh.catch(() => {}));
      return cached;
    }
    return refresh;
  })());
});
