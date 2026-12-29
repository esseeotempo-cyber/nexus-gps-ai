import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync("public/sw.js", "utf8");
const mapCanvas = readFileSync("src/components/MapCanvas.tsx", "utf8");
const registerWorker = readFileSync("src/components/RegisterWorker.tsx", "utf8");
const offlinePanel = readFileSync("src/components/OfflineCatalogPanel.tsx", "utf8");

assert.match(registerWorker, /serviceWorker\.register\(["']\/sw\.js["']\)/, "O app precisa registrar o service worker.");
assert.match(worker, /nexus-map-tiles-v1/, "O service worker precisa manter a cache de mapas.");
assert.match(worker, /tiles\.openfreemap\.org/, "Tiles vetoriais do OpenFreeMap precisam entrar na política offline.");
assert.match(worker, /cache\.match\(request\)/, "A navegação precisa consultar o shell salvo.");
assert.match(worker, /cache\.put\(request, response\.clone\(\)\)/, "A navegação online precisa salvar o shell para uso offline.");
assert.match(worker, /cache\.match\(new URL\("\/", self\.location\.origin\)\.href\)/, "A navegação offline precisa ter fallback para a raiz.");
assert.match(mapCanvas, /Baixar área para offline/, "O mapa precisa expor o comando de download da área.");
assert.match(mapCanvas, /nexus-map-tiles-v1/, "O download da área precisa gravar na mesma cache do service worker.");
assert.match(offlinePanel, /Busca OSM offline pronta/, "O painel deve informar o escopo real do pacote de busca.");
console.log("Offline Android: registro do service worker, shell, cache de tiles e download da área verificados.");
