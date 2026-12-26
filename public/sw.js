// NEXUS GPS AI — cache offline do app, pacotes OSM e blocos de mapa já visitados.
// Dados pessoais, rotas, trânsito e APIs não são armazenados por esta política.
const CACHE = "nexus-v4";
const PACKAGE_CACHE = "nexus-osm-packages-v1";
const MAP_CACHE = "nexus-map-tiles-v1";
const PRECACHE = ["/offline", "/catalog/manifest.json", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"];
const MAP_HOSTS = new Set([
  "tile.openstreetmap.org",
  "tiles.openfreemap.org",
  "s3.amazonaws.com",
]);

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => ![CACHE, PACKAGE_CACHE, MAP_CACHE].includes(k)).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Catálogo: rede primeiro, manifesto local como fallback.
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

  // Pacotes explicitamente baixados pelo painel offline.
  if (url.origin === self.location.origin && url.pathname.startsWith("/catalog/")) {
    e.respondWith((async () => {
      const cache = await caches.open(PACKAGE_CACHE);
      return (await cache.match(req, { ignoreVary: true })) || fetch(req);
    })());
    return;
  }

  // Cache limitado aos tiles vetoriais, fontes e relevo do provedor do mapa.
  // Assim, áreas que o usuário já visualizou podem continuar aparecendo sem rede.
  if (MAP_HOSTS.has(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(MAP_CACHE);
      const cached = await cache.match(req, { ignoreVary: true });
      if (cached) return cached;
      try {
        const response = await fetch(req);
        if (response.ok && (response.type === "basic" || response.type === "cors")) {
          await cache.put(req, response.clone());
        }
        return response;
      } catch {
        return cached || Response.error();
      }
    })());
    return;
  }

  // Outros recursos externos: só consulta o cache de pacotes offline; não captura
  // indiscriminadamente APIs, tráfego ou dados de navegação.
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
