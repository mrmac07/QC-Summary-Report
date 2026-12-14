const CACHE_NAME = 'qc-summary-report-v6.1';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './js/state.js',
  './js/eml.js',
  './js/cropper.js',
  './js/ui.js',
  './js/app.js',
  './manifest.json'
];
const ICON_ASSETS = [
  './favicon.png',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll([...CORE_ASSETS, ...ICON_ASSETS]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isIcon = /\.(png|ico|svg|webp)$/i.test(url.pathname);

  if (isIcon) {
    // Cache-first for static icons
    event.respondWith(
      caches.match(event.request).then(cached => cached || fetch(event.request).then(resp => {
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
        }
        return resp;
      }))
    );
    return;
  }

  // Network-first with cache fallback for HTML, CSS, JS, and manifest
  // Ensures GitHub Pages updates appear immediately while staying 100% offline-capable
  event.respondWith(
    fetch(event.request)
      .then(resp => {
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
        }
        return resp;
      })
      .catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html')))
  );
});
