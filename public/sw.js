// NEXUS GPS AI — cache offline do app, pacotes OSM e recursos cartográficos.
const CACHE = "nexus-v5";
const PACKAGE_CACHE = "nexus-osm-packages-v1";
const MAP_CACHE = "nexus-map-tiles-v1";
const PRECACHE = ["/offline", "/catalog/manifest.json", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"];
const MAP_HOSTS = new Set(["tile.openstreetmap.org", "tiles.openfreemap.org", "s3.amazonaws.com"]);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => ![CACHE, PACKAGE_CACHE, MAP_CACHE].includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin && url.pathname === "/api/catalog") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) || (await cache.match("/catalog/manifest.json")) || Response.error();
      }
    })());
    return;
  }

  if (url.origin === self.location.origin && url.pathname.startsWith("/catalog/")) {
    event.respondWith((async () => {
      const cache = await caches.open(PACKAGE_CACHE);
      return (await cache.match(request, { ignoreVary: true })) || fetch(request);
    })());
    return;
  }

  if (MAP_HOSTS.has(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(MAP_CACHE);
      const cached = await cache.match(request, { ignoreVary: true });
      // Online: atualiza em segundo plano de forma síncrona para evitar tiles antigos.
      // Offline: devolve somente recursos que já foram guardados localmente.
      try {
        const response = await fetch(request);
        if (response.ok && (response.type === "basic" || response.type === "cors")) {
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        return cached || new Response("Recurso cartográfico não baixado para uso offline.", {
          status: 503,
          statusText: "Offline map resource unavailable",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    })());
    return;
  }

  if (url.origin !== self.location.origin) {
    event.respondWith((async () => {
      const cached = await (await caches.open(PACKAGE_CACHE)).match(request, { ignoreVary: true });
      if (cached) return cached;
      return fetch(request);
    })());
    return;
  }

  if (request.mode === "navigate" && !url.pathname.startsWith("/api/")) {
    event.respondWith(fetch(request).catch(() => caches.match("/offline").then((response) => response || Response.error())));
  }
});
