const CACHE = 'harmonica-v5';
const NOTES = ['A3', 'B3', 'Db4', 'E4', 'Ab4', 'A4', 'B4', 'Db5', 'D5', 'E5', 'Gb5', 'Ab5', 'A5', 'B5', 'Db6', 'D6', 'E6', 'Gb6', 'A6'];
const FILES = [
  './', './index.html', './style.css', './app.js', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  ...Array.from({ length: 7 }, (_, index) => `./samples/acoustic/${index + 1}.flac`),
  ...NOTES.map(note => `./samples/${note}.mp3`)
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
    if (url.pathname.startsWith(`${scope.pathname}samples/`)) {
      const cached = await cache.match(event.request);
      if (cached) return cached;
    }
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
