// NEXUS GPS AI — shell do app, pacotes OSM e tiles de mapa para uso offline.
// Não armazena rotas pessoais, trânsito ao vivo nem respostas de APIs.
const CACHE = "nexus-v5";
const PACKAGE_CACHE = "nexus-osm-packages-v1";
const MAP_CACHE = "nexus-map-tiles-v1";
const PRECACHE = ["/offline", "/catalog/manifest.json", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"];
const MAP_HOSTS = new Set([
  "tile.openstreetmap.org",
  "tiles.openfreemap.org",
  "s3.amazonaws.com",
]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => ![CACHE, PACKAGE_CACHE, MAP_CACHE].includes(key))
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && (response.type === "basic" || response.type === "cors")) {
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  // Catálogo: rede primeiro; usa a última cópia válida ou o manifesto embarcado sem rede.
  if (sameOrigin && url.pathname === "/api/catalog") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) ||
          (await cache.match("/catalog/manifest.json")) ||
          Response.error();
      }
    })());
    return;
  }

  // Arquivos baixados explicitamente no painel de mapas offline.
  if (sameOrigin && url.pathname.startsWith("/catalog/")) {
    event.respondWith(cacheFirst(request, PACKAGE_CACHE).catch(() => Response.error()));
    return;
  }

  // Tiles vetoriais, raster, fontes e relevo: cache-first após o primeiro acesso.
  // O botão "Baixar área para offline" também grava os tiles nesta mesma cache.
  if (MAP_HOSTS.has(url.hostname)) {
    event.respondWith(cacheFirst(request, MAP_CACHE).catch(() => Response.error()));
    return;
  }

  if (!sameOrigin) {
    event.respondWith((async () => {
      const cached = await (await caches.open(PACKAGE_CACHE)).match(request, { ignoreVary: true });
      return cached || fetch(request);
    })());
    return;
  }

  // Assets versionados do Next.js: mantêm o shell executável sem internet.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request, CACHE).catch(() => Response.error()));
    return;
  }

  // Guarda a página do app depois da primeira abertura online. Em modo avião,
  // tenta a URL exata, depois a raiz já guardada e por fim a página offline.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) ||
          (await cache.match(new URL("/", self.location.origin).href)) ||
          (await cache.match("/offline")) ||
          Response.error();
      }
    })());
  }
});
