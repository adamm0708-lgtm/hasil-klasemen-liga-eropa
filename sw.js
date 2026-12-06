/* Service worker — Hasil & Klasemen Liga.
   Caches the app shell only (HTML/JS/CSS/icons). Live data from ESPN and
   TheSportsDB is NEVER cached — it always goes to the network so scores
   and standings stay fresh. */
var CACHE = 'klasemen-liga-v3';
var SHELL = [
  './',
  'index.html',
  'app.js',
  'style.css',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-512-maskable.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  /* Ambil file shell langsung dari jaringan (cache: 'reload') — GitHub Pages
     memberi cache-control 10 menit, jadi tanpa ini install bisa menyimpan
     salinan lama. */
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return Promise.all(SHELL.map(function (u) {
        return cache.add(new Request(u, { cache: 'reload' }));
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  // Only handle same-origin requests; API calls to ESPN/TheSportsDB pass through.
  if (url.origin !== self.location.origin) return;
  if (event.request.method !== 'GET') return;

  if (event.request.mode === 'navigate') {
    // Navigation: network first, fall back to the cached shell offline.
    event.respondWith(
      fetch(event.request, { cache: 'reload' }).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put('index.html', copy); });
        return res;
      }).catch(function () { return caches.match('index.html'); })
    );
    return;
  }

  // Static shell files: cache first, refresh in the background (bypassing
  // the HTTP cache so updates arrive on the next load, not after 10 minutes).
  event.respondWith(
    caches.match(event.request).then(function (cached) {
      var network = fetch(event.request, { cache: 'reload' }).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(event.request, copy); });
        }
        return res;
      }).catch(function () { return cached; });
      return cached || network;
    })
  );
});
