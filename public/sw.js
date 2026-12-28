const CACHE_NAME = 'cercanias-sim-v1';
const ASSETS = [
  './',
  './index.html',
  './data/esquema.json',
  './data/red-madrid.json',
  './data/vias-madrid.geojson',
  './data/madrid.pmtiles',
  './data/madrid-regional.pmtiles',
  './data/incidencias.json',
  './data/eventos-anuales.json',
  './img/renfe/cercanias-logo.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
});

self.addEventListener('fetch', (event) => {
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
