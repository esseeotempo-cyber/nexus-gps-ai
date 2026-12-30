// NEXUS GPS AI — shell do app, pacotes OSM e tiles de mapa para uso offline.
// Não armazena rotas pessoais, trânsito ao vivo nem respostas de APIs.
const CACHE = "nexus-v6";
const PACKAGE_CACHE = "nexus-osm-packages-v1";
const MAP_CACHE = "nexus-map-tiles-v1";
const FONTS = ["Regular", "Bold"].flatMap((weight) =>
  ["0-255", "256-511", "8192-8447"].map((range) => `/fonts/Noto%20Sans%20${weight}/${range}.pbf`));
const PRECACHE = ["/offline", "/catalog/manifest.json", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", ...FONTS];
// Só estas páginas são guardadas: links compartilhados e telas de conta ficam fora do cache.
const SHELL_PAGES = new Set(["/", "/offline"]);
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

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request, { ignoreVary: true })) || Response.error();
  }
}

// O provedor versiona o caminho dos tiles. Sem rede, serve o mesmo z/x/y de uma versão salva.
async function mapTile(request) {
  try {
    return await cacheFirst(request, MAP_CACHE);
  } catch {
    const tile = new URL(request.url).pathname.match(/\/\d+\/\d+\/\d+\.pbf$/)?.[0];
    if (!tile) return Response.error();
    const cache = await caches.open(MAP_CACHE);
    const other = (await cache.keys()).find((key) => key.url.startsWith("https://tiles.openfreemap.org/") && key.url.endsWith(tile));
    return (other && (await cache.match(other))) || Response.error();
  }
}

self.addEventListener("message", (event) => {
  if (event.data?.type !== "warm" || !Array.isArray(event.data.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(event.data.urls.map(async (value) => {
      const url = new URL(value, self.location.origin);
      if (url.origin !== self.location.origin) return;
      const asset = url.pathname.startsWith("/_next/static/");
      if (!asset && !SHELL_PAGES.has(url.pathname)) return;
      if (asset && (await cache.match(url.href))) return;
      try {
        const response = await fetch(url.href);
        if (response.ok) await cache.put(url.href, response);
      } catch {
        // Sem rede: tenta de novo na próxima visita.
      }
    }));
  })());
});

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

  // O manifesto muda a cada publicação: rede primeiro.
  if (sameOrigin && url.pathname === "/catalog/manifest.json") {
    event.respondWith(networkFirst(request, CACHE));
    return;
  }

  // Arquivos do catálogo: cópia salva pelo painel; quem grava o cache é o painel.
  if (sameOrigin && url.pathname.startsWith("/catalog/")) {
    event.respondWith((async () =>
      (await (await caches.open(PACKAGE_CACHE)).match(request, { ignoreVary: true })) || fetch(request))());
    return;
  }

  // TileJSON do mapa: rede primeiro, para acompanhar novas versões publicadas.
  if (url.hostname === "tiles.openfreemap.org" && /^\/planet(\/latest)?$/.test(url.pathname)) {
    event.respondWith(networkFirst(request, MAP_CACHE));
    return;
  }

  // Tiles vetoriais, raster, fontes e relevo: cache-first após o primeiro acesso.
  // O botão "Baixar área para offline" também grava os tiles nesta mesma cache.
  if (MAP_HOSTS.has(url.hostname)) {
    event.respondWith(mapTile(request));
    return;
  }

  // Demais origens (CDN de pacotes, busca, APIs) seguem direto para a rede, com Range e CORS intactos.
  if (!sameOrigin) return;

  // Assets versionados do Next.js e fontes do mapa: mantêm o app executável sem internet.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/fonts/")) {
    event.respondWith(cacheFirst(request, CACHE).catch(() => Response.error()));
    return;
  }

  // Guarda a página do app depois da primeira abertura online.
  if (request.mode === "navigate" && !url.pathname.startsWith("/api/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const shell = SHELL_PAGES.has(url.pathname);
      try {
        const response = await fetch(request);
        if (shell && response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (shell && ((await cache.match(request)) ||
            (await cache.match(new URL(url.pathname, self.location.origin).href)))) ||
          (await cache.match("/offline")) ||
          Response.error();
      }
    })());
  }
});
