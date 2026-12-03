/* Надійний Service Worker для GitHub Pages (виключно відносні шляхи від scope):
   - HTML-сторінки: network-first з офлайн-фолбеком у кеш;
   - Оболонка (CSS, JS, manifest, route.json): stale-while-revalidate;
   - Важкі незмінні асети (vendor/*, .glb, .mind, шрифти, зображення): cache-first. */
const SHELL_CACHE = "karpaty-shell-v6";
const ASSET_CACHE = "karpaty-assets-v6";
const VALID_CACHES = [SHELL_CACHE, ASSET_CACHE];

const PRECACHE_SHELL = [
  "./",
  "./index.html",
  "./marker.html",
  "./manifest.json",
  "./css/app.css",
  "./js/quality.js",
  "./js/gestures.js",
  "./js/fx.js",
  "./js/audio.js",
  "./js/profile.js",
  "./js/app.js",
  "./assets/data/route.json"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(PRECACHE_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => !VALID_CACHES.includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isImmutableAsset(pathname) {
  return /\/vendor\/|\.(glb|mind|woff2|webp|png)$/i.test(pathname);
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 1. HTML-навігація: network-first, щоб оновлення коду на GitHub Pages підтягувались одразу
  if (req.mode === "navigate" || /\.html$/i.test(url.pathname) || url.pathname.endsWith("/")) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then(c => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || caches.match("./index.html")))
    );
    return;
  }

  // 2. Важкі незмінні асети (vendor, .glb, .mind, шрифти, растр): cache-first
  if (isImmutableAsset(url.pathname)) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(cache =>
        cache.match(req).then(cached => {
          if (cached) return cached;
          return fetch(req).then(res => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  // 3. CSS / JS / JSON: stale-while-revalidate
  event.respondWith(
    caches.open(SHELL_CACHE).then(cache =>
      cache.match(req).then(cached => {
        const net = fetch(req)
          .then(res => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    )
  );
});
