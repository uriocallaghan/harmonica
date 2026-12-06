const CACHE = 'harmonica-v1';
const NOTES = ['A3', 'B3', 'Db4', 'E4', 'Ab4', 'A4', 'B4', 'Db5', 'D5', 'E5', 'Gb5', 'Ab5', 'A5', 'B5', 'Db6', 'D6', 'E6', 'Gb6', 'A6'];
const FILES = [
  './', './index.html', './style.css', './app.js', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  ...NOTES.map(note => `./samples/${note}.mp3`)
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('harmonica-') && key !== CACHE).map(key => caches.delete(key))
  )));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request)));
});
