// Red primero (recibe actualizaciones), caché como respaldo sin internet.
const CACHE = 'planificador-v2';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'css/print.css',
  'js/ui.js', 'js/views.js', 'js/dialogs.js', 'js/scheduler.js', 'js/store.js',
  'js/sync.js', 'js/dates.js', 'js/defaults.js', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith(fetch(request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then((c) => c.put(request, copy));
    }
    return response;
  }).catch(() => caches.match(request, { ignoreSearch: true })));
});
