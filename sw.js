const CACHE = 'harmonica-v7';
const FILES = [
  './', './index.html', './style.css', './app.js', './reed-processor.js', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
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
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    let response;
    try {
      response = await fetch(event.request, { cache: 'no-cache' });
    } catch (error) {
      const cached = await cache.match(event.request) ||
        (event.request.mode === 'navigate' && await cache.match('./index.html'));
      if (cached) return cached;
      throw error;
    }
    if (response.ok) {
      try {
        await cache.put(event.request, response.clone());
      } catch (error) {
        console.error('Unable to update offline cache:', error);
      }
    }
    return response;
  })());
});
