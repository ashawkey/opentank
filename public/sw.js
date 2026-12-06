// Lightweight Cache-First Service Worker for static game assets (web build only).
// Intentionally excludes HTML/JS/manifest.json so app updates always take effect immediately.
const ASSET_CACHE_PREFIX = 'opentank-assets-';
const ASSET_CACHE_NAME = `${ASSET_CACHE_PREFIX}v1`;
const CACHEABLE_ASSET_RE = /\/assets\/(?:map|sprites|audio|data)\//i;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(ASSET_CACHE_PREFIX) && key !== ASSET_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!CACHEABLE_ASSET_RE.test(url.pathname)) return;

  event.respondWith(
    caches.open(ASSET_CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) {
        void cache.put(request, response.clone());
      }
      return response;
    })
  );
});
