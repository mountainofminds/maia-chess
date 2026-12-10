// Offline support: app files are served from cache and refreshed in the background;
// libraries from the CDNs are cached on first use. The model is cached by app.js itself.
const SHELL = 'maia-shell-v1';
const CDN = 'maia-cdn-v1';
const KEEP = [SHELL, CDN, 'maia-model-v1'];
const FILES = ['./', './index.html', './style.css', './app.js', './manifest.webmanifest',
  './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The model download is handled (and cached) by the page.
  if (url.hostname.endsWith('huggingface.co') || url.pathname.endsWith('.onnx')) return;

  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'esm.sh') {
    e.respondWith(
      caches.open(CDN).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') c.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  if (url.origin === location.origin) {
    e.respondWith(
      caches.open(SHELL).then(async (c) => {
        const hit = await c.match(req, { ignoreSearch: true });
        const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
        return hit || net;
      })
    );
  }
});
