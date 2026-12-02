const CACHE = 'dava-v2';
const SHELL = ['./', './index.html', './manifest.json', './sync.js', './firebase-config.js', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.png'];
const CDN = ['cdn.tailwindcss.com', 'cdn.jsdelivr.net', 'unpkg.com', 'www.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

function put(req, res) {
  if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && !CDN.includes(url.hostname)) return;   // lalu lintas Firebase/Google API dibiarkan lewat

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => { put('./index.html', res.clone()); return res; })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }
  if (same) {   // file aplikasi: internet dulu supaya selalu versi terbaru
    event.respondWith(fetch(req).then((res) => put(req, res)).catch(() => caches.match(req)));
    return;
  }
  event.respondWith(   // CDN: cache dulu, perbarui di belakang layar
    caches.match(req).then((cached) => cached || fetch(req).then((res) => put(req, res))).catch(() => caches.match(req))
  );
});
