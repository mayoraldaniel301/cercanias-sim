const CACHE_NAME = 'cercanias-sim-v3';
const ASSETS = [
  './',
  './index.html',
  './maplibre-gl-worker.mjs',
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
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const rangeHeader = req.headers.get('range');

  if (rangeHeader) {
    event.respondWith(
      caches.match(req.url).then(async (cached) => {
        if (!cached) return fetch(req);
        const buf = await cached.arrayBuffer();
        const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        const start = m ? Number(m[1]) : 0;
        const end = m && m[2] ? Math.min(Number(m[2]), buf.byteLength - 1) : buf.byteLength - 1;
        const slice = buf.slice(start, end + 1);
        return new Response(slice, {
          status: 206,
          statusText: 'Partial Content',
          headers: {
            'Content-Range': `bytes ${start}-${end}/${buf.byteLength}`,
            'Content-Length': String(slice.byteLength),
            'Accept-Ranges': 'bytes',
            'Content-Type': 'application/octet-stream',
          },
        });
      })
    );
    return;
  }

  if (req.mode === 'navigate' || req.url.endsWith('.html') || req.url.endsWith('/')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((c) => c || Response.error()))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});
