/* ==========================================================================
   CMScash — sw.js
   Service Worker: caching app shell agar aplikasi bisa di-install & jalan
   offline. Strategi: Cache First untuk aset statis, Network First (dengan
   fallback cache) untuk request lain.
   ========================================================================== */

const CACHE_NAME = 'cmscash-cache-v1';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './db.js',
  './manifest.json',
  './icon/Logo.png',
];

// Aset CDN eksternal (Chart.js, jsPDF, html2canvas, Lucide) turut di-cache
// agar app tetap berfungsi offline setelah pemuatan pertama.
const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://unpkg.com/lucide@latest/dist/umd/lucide.min.js',
];

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js")
            .then(reg => console.log("SW registered", reg))
            .catch(err => console.error(err));
    });
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL);
      // CDN assets dicache best-effort — jangan gagalkan install jika salah satu gagal
      await Promise.allSettled(
        CDN_ASSETS.map((url) => cache.add(new Request(url, { mode: 'cors' })).catch(() => null))
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        // Cache First untuk aset yang sudah tersimpan
        // Update cache di background (stale-while-revalidate ringan)
        fetch(req).then((res) => {
          if (res && res.ok) caches.open(CACHE_NAME).then((c) => c.put(req, res));
        }).catch(() => {});
        return cached;
      }
      return fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const resClone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, resClone));
          }
          return res;
        })
        .catch(() => {
          // Fallback offline: untuk navigasi halaman, kembalikan index.html dari cache
          if (req.mode === 'navigate') return caches.match('./index.html');
          return new Response('', { status: 408, statusText: 'Offline' });
        });
    })
  );
});
