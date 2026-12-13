// Race Day Winner service worker — network-first app shell; never caches live race data (/data/), external APIs or auth calls.
const CACHE_NAME = 'race-day-winner-v2';
const PRECACHE = [
  './', './index.html', './style.css', './manifest.webmanifest',
  './js/app.js', './js/engine.js', './js/live.js', './js/store.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-192.png', './icons/maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('race-day-winner-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // third-party APIs, Google auth, CDNs: never intercepted or cached
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (url.pathname.includes('/data/') || url.pathname.endsWith('.json') && !url.pathname.endsWith('manifest.webmanifest')) return; // live race data: always network, never cached
  if (/\/(api|auth|oauth|login|token)(\/|$)/i.test(url.pathname) || /[?&](token|key|code)=/i.test(url.search)) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
  );
});
