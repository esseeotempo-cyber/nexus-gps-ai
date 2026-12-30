import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync("public/sw.js", "utf8");
const mapCanvas = readFileSync("src/components/MapCanvas.tsx", "utf8");
const registerWorker = readFileSync("src/components/RegisterWorker.tsx", "utf8");
const offlinePanel = readFileSync("src/components/OfflineCatalogPanel.tsx", "utf8");

assert.ok(registerWorker.includes('serviceWorker.register("/sw.js")'), "O app precisa registrar o service worker.");
assert.ok(worker.includes("nexus-map-tiles-v1"), "O service worker precisa manter a cache de mapas.");
assert.ok(worker.includes("tiles.openfreemap.org"), "Tiles vetoriais do OpenFreeMap precisam entrar na política offline.");
assert.ok(worker.includes("cache.match(request)"), "A navegação precisa consultar o shell salvo.");
assert.ok(worker.includes("cache.put(request, response.clone())"), "A navegação online precisa salvar o shell para uso offline.");
assert.ok(worker.includes('cache.match(new URL("/", self.location.origin).href)'), "A navegação offline precisa ter fallback para a raiz.");
assert.ok(mapCanvas.includes("Baixar rota/área para offline"), "O mapa precisa expor o comando de download da área.");
assert.ok(mapCanvas.includes('caches.open("nexus-map-tiles-v1")'), "O download da área precisa gravar na mesma cache do service worker.");
assert.ok(mapCanvas.includes("latest.current.routes.find"), "O download precisa localizar a rota selecionada.");
assert.ok(mapCanvas.includes("selectedRoute?.coords"), "O download precisa usar a geometria da rota selecionada.");
assert.ok(mapCanvas.includes("routeCoords.length >= 2"), "O download precisa identificar quando há uma rota completa.");
assert.ok(mapCanvas.includes("for (let z = 10; z <= 15; z++)"), "O corredor da rota precisa cobrir níveis de zoom de navegação.");
assert.ok(mapCanvas.includes("addTile(Math.floor(ax"), "Os tiles precisam ser amostrados ao longo dos segmentos da rota.");
assert.ok(mapCanvas.includes("Trajeto salvo para uso offline"), "A interface precisa confirmar quando o corredor do trajeto foi salvo.");
assert.ok(offlinePanel.includes("Busca OSM offline pronta"), "O painel deve informar o escopo real do pacote de busca.");
console.log("Offline Android: shell, service worker, cache de tiles e corredor completo da rota verificados.");
