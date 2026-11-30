const CACHE_NAME = 'catur-wars-v6';
const ASSETS = [
  '/',
  '/play',
  '/landing.css',
  '/landing.js',
  '/styles.css',
  '/app.js',
  '/manifest.webmanifest',
  '/icons/catur-wars.svg',
  '/media/sky-clouds.png',
  '/media/check-sound.m4a',
  '/media/victory-sound.m4a'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const { pathname } = new URL(request.url);
  if (pathname.startsWith('/socket.io/') || pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('/')))
  );
});
