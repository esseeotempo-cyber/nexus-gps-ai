// Guarda só a página offline e os ícones estáticos. Rotas, trânsito, API e dados pessoais nunca vão para o cache.
const CACHE = "nexus-v3";
const PACKAGE_CACHE = "nexus-osm-packages-v1";
const PRECACHE = ["/offline", "/catalog/manifest.json", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PACKAGE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname === "/api/catalog" && url.origin === self.location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(req);
        if (response.ok) await cache.put(req, response.clone());
        return response;
      } catch {
        return (await cache.match(req)) || (await cache.match("/catalog/manifest.json")) || Response.error();
      }
    })());
    return;
  }
  if (url.origin === self.location.origin && url.pathname.startsWith("/catalog/")) {
    e.respondWith((async () => {
      const cache = await caches.open(PACKAGE_CACHE);
      return (await cache.match(req, { ignoreVary: true })) || fetch(req);
    })());
    return;
  }
  if (url.origin !== self.location.origin) {
    e.respondWith((async () => {
      const cached = await (await caches.open(PACKAGE_CACHE)).match(req, { ignoreVary: true });
      return cached || fetch(req);
    })());
    return;
  }
  if (req.mode !== "navigate" || url.pathname.startsWith("/api/")) return;
  e.respondWith(fetch(req).catch(() => caches.match("/offline").then((r) => r || Response.error())));
});
