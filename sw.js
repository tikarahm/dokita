// Dokita service worker: keeps the app (and the libraries it loads) available offline.
const CACHE = 'dokita-v1.2.0';
const SHELL = ['./', 'index.html', 'app.js', 'i18n.js', 'scan.js', 'cv-worker.js', 'pdfview.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const LIBS = ['https://www.gstatic.com/firebasejs/', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@', 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('dokita-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = req.url;
  // Versioned libraries: cache first.
  if (LIBS.some(p => url.startsWith(p))) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }
  // App files: network first, fall back to cache when offline.
  if (new URL(url).origin === self.location.origin) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(async () => (await caches.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? caches.match('index.html') : Response.error())));
  }
});
