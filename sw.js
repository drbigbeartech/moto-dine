const CACHE_NAME = 'moto-dine-v10';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './restaurants-data.js',
  './app.js',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/dine-courtyard.jpg',
  './assets/dine-braai.jpg',
  './assets/dine-cafe.jpg',
  './assets/dine-rooftop.jpg',
  './assets/dine-pizza.jpg',
  './assets/dine-veranda.jpg'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(CORE_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) return cached;
      return fetch(e.request)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
