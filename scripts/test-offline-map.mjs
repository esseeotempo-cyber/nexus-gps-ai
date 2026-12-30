// Teste de comportamento do mapa offline em Chromium. Requer `npm run build` antes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { makePmtiles } from "./pmtiles-fixture.mjs";

const port = Number(process.env.OFFLINE_TEST_PORT || 3101);
const app = `http://localhost:${port}`;
// URL publicada de verdade: o navegador precisa trocá-la pela rota do próprio app.
const published = "https://github.com/esseeotempo-cyber/nexus-gps-ai/releases/download/offline-south-current/br-sul.pmtiles";
const upstreamPort = port + 1;
// Como no pacote real, o cabeçalho cobre além da Região Sul (inclui São Paulo).
const archive = makePmtiles([-59.55, -34.86, -44.25, -22.51]);
const sha = createHash("sha256").update(archive).digest("hex");
const catalog = JSON.parse(readFileSync("public/catalog/manifest.json", "utf8"));
Object.assign(catalog.packages.find((p) => p.id === "br-sul"), {
  status: "available", version: "fixture", sizeBytes: archive.length, sha256: sha,
  files: { mapTiles: { url: published, sizeBytes: archive.length, sha256: sha, format: "pmtiles" }, searchIndex: null, routingGraph: null },
});
const pass = (text) => console.log(`PASS ${text}`);

let server, browser;
async function startServer() {
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", String(port)], {
    stdio: "ignore", env: { ...process.env, DATABASE_URL: "", OFFLINE_MAPS_RELEASE_BASE: `http://localhost:${upstreamPort}/` },
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${app}/health`)).ok) return; } catch { /* aguardando */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("O Next.js não respondeu.");
}
async function stopServer() {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
}

const json = (body) => ({ contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
const ranges = [];
const methods = [];
let closedUpstream;
const upstreamClosed = new Promise((resolve) => { closedUpstream = resolve; });
let cdnMode = "truncated";
// O Playwright continua respondendo ao service worker com setOffline; as rotas precisam cair também.
let offline = false;

// Imita o armazenamento da release: aceita Range e, como o GitHub, não envia CORS.
const upstream = createServer((request, response) => {
  if (request.url !== "/br-sul.pmtiles") return response.writeHead(404).end();
  const range = request.headers.range;
  ranges.push(range ?? null);
  methods.push(request.method);
  if (cdnMode === "slow") {
    response.on("close", closedUpstream);
    return response.writeHead(200).write(archive.subarray(0, 100));
  }
  if (cdnMode === "hang") return;
  if (cdnMode === "missing") return response.writeHead(404).end();
  if (cdnMode === "error") return response.writeHead(500).end();
  if (cdnMode === "no-total") return response.writeHead(206, { "Content-Range": "bytes 0-0/*" }).end("x");
  if (cdnMode === "ok" && range && Number(range.match(/bytes=(\d+)-/)[1]) >= archive.length) {
    return response.writeHead(416, { "Content-Range": `bytes */${archive.length}` }).end("erro do armazenamento");
  }
  if (cdnMode === "truncated") return response.writeHead(200).end(archive.subarray(0, 100));
  if (cdnMode === "corrupt") return response.writeHead(200).end(Buffer.alloc(archive.length, 1));
  const [, from, to] = range?.match(/bytes=(\d+)-(\d*)/) ?? [];
  const start = Number(from ?? 0), end = to ? Number(to) : archive.length - 1;
  response.writeHead(range ? 206 : 200, {
    "Content-Length": end - start + 1, ...(range ? { "Content-Range": `bytes ${start}-${end}/${archive.length}` } : {}),
  });
  response.end(archive.subarray(start, end + 1));
});

async function run() {
  await new Promise((resolve) => upstream.listen(upstreamPort, resolve));
  await startServer();
  assert.equal((await fetch(`${app}/api/offline-maps/outro.pmtiles`)).status, 404);
  assert.equal((await fetch(`${app}/api/offline-maps/br-pr.pmtiles`)).status, 404);
  cdnMode = "ok";
  const part = await fetch(`${app}/api/offline-maps/br-sul.pmtiles`, { headers: { Range: "bytes=7-" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes 7-${archive.length - 1}/${archive.length}`);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), archive.subarray(7));
  pass("a rota do app repassa o Range e recusa nomes fora da release");
  const url = `${app}/api/offline-maps/br-sul.pmtiles`;
  const closed = await fetch(url, { headers: { Range: "bytes=0-6" } });
  assert.equal(closed.status, 206);
  assert.equal((await closed.arrayBuffer()).byteLength, 7);
  const calls = ranges.length;
  for (const bad of ["bytes=-5", "bytes=0-1,3-4", "bytes=9-3", "bytes=abc"]) {
    assert.equal((await fetch(url, { headers: { Range: bad } })).status, 416, bad);
  }
  assert.equal(ranges.length, calls, "Range inválido chegou à release");
  const beyond = await fetch(url, { headers: { Range: `bytes=${archive.length}-` } });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers.get("content-range"), `bytes */${archive.length}`);
  assert.equal((await beyond.arrayBuffer()).byteLength, 0);
  const head = await fetch(url, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("accept-ranges"), "bytes");
  assert.equal(head.headers.get("content-length"), String(archive.length));
  assert.equal(ranges.length, calls + 2);
  assert.equal(methods.at(-1), "GET");
  assert.equal(ranges.at(-1), "bytes=0-0", "o HEAD pediu mais que 1 byte à release");
  assert.equal((await fetch(`${app}/api/offline-maps/outro.pmtiles`, { method: "HEAD" })).status, 404);
  assert.equal((await fetch(`${app}/api/offline-maps-head/br-sul.pmtiles`)).status, 405);
  pass("intervalos inválidos recebem 416, e HEAD informa o tamanho pedindo só 1 byte");
  // "truncated" responde 200, ignorando o Range; "hang" nunca responde.
  for (const [mode, status] of [["truncated", 502], ["error", 502], ["no-total", 502], ["missing", 404], ["hang", 504]]) {
    cdnMode = mode;
    assert.equal((await fetch(url, { method: "HEAD" })).status, status, `HEAD com release em modo ${mode}`);
  }
  pass("HEAD trata status inesperado, Content-Range inválido e timeout da release");
  cdnMode = "slow";
  const abort = new AbortController();
  const slow = await fetch(url, { signal: abort.signal });
  await slow.body.getReader().read();
  abort.abort();
  await Promise.race([upstreamClosed, new Promise((_, reject) => setTimeout(() => reject(new Error("o download na release não foi cancelado")), 5000).unref())]);
  pass("cancelar no cliente encerra o download na release");
  cdnMode = "truncated";
  browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Nenhum acesso real à internet: todas as origens externas são simuladas.
  await context.route((url) => url.origin !== app, async (route) => {
    if (offline) return route.abort("internetdisconnected");
    const url = new URL(route.request().url());
    // Como no GitHub real, o download direto é bloqueado pelo navegador.
    if (url.href === published) return route.abort("blockedbyclient");
    if (url.href === "https://tiles.openfreemap.org/planet/latest") {
      return route.fulfill(json({ tilejson: "3.0.0", tiles: ["https://tiles.openfreemap.org/planet/v1/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 }));
    }
    return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, body: "" });
  });
  await context.route(`${app}/api/catalog`, (route) => route.fulfill(json(catalog)));

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${app}/offline`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();

  const card = page.locator('[data-package-id="br-sul"]');
  await card.waitFor({ state: "visible" });
  await card.getByRole("button", { name: "Baixar mapa offline" }).waitFor({ state: "visible" }).catch(async () => {
    throw new Error(`O pacote br-sul não apresentou o botão de download. Conteúdo da tela: ${(await page.locator("body").innerText()).slice(0, 3000)}`);
  });
  const stored = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const files = {};
    for await (const [name, handle] of root.entries()) files[name] = (await handle.getFile()).size;
    const records = await new Promise((resolve) => {
      const open = indexedDB.open("nexus-offline", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("packages", { keyPath: "id" });
      open.onsuccess = () => {
        const get = open.result.transaction("packages").objectStore("packages").getAll();
        get.onsuccess = () => { open.result.close(); resolve(get.result.map((r) => r.id)); };
      };
    });
    return { files, records };
  });
  const file = `nexus-${sha}.pmtiles`;

  await card.getByRole("button", { name: "Baixar mapa offline" }).click();
  await page.getByText("terminou incompleto").waitFor();
  assert.deepEqual(await stored(), { files: { [file]: 100 }, records: [] });
  pass("download truncado mantém o parcial e não registra o pacote");

  cdnMode = "ok";
  await card.getByRole("button", { name: "Continuar download" }).click();
  await page.getByText("salvo neste aparelho").waitFor();
  assert.equal(ranges.at(-1), "bytes=100-");
  assert.deepEqual(await stored(), { files: { [file]: archive.length }, records: ["br-sul"] });
  await card.getByText("Mapa: no aparelho").waitFor();
  await card.getByText("Rotas: não publicado").waitFor();
  pass("retomada com Range, SHA-256 conferido e capacidades separadas no painel");

  await context.grantPermissions(["geolocation"], { origin: app });
  await context.setGeolocation({ latitude: -23.55, longitude: -46.63 });
  await page.goto(app);
  await page.locator('[data-map-source="local"]').waitFor();
  await page.getByRole("button", { name: "Usar minha localização" }).click();
  await page.locator('[data-map-source="online"]').waitFor();
  pass("com rede e fora da Região Sul, o mapa volta ao online mesmo dentro do cabeçalho do pacote");

  // Área visível salva pelo botão precisa usar o mesmo TileJSON/caminho do mapa.
  await page.goto(app);
  await page.locator('[data-map-source="local"]').waitFor();
  pass("com rede e dentro da área do pacote, o mapa usa o arquivo local");
  await page.waitForFunction(async () => {
    const cache = await caches.open("nexus-v6");
    const keys = (await cache.keys()).map((k) => new URL(k.url).pathname);
    return keys.includes("/") && keys.some((k) => k.startsWith("/_next/static/"));
  });
  await page.waitForTimeout(3000);
  await page.evaluate(async () => {
    await (await caches.open("nexus-map-tiles-v1")).put("https://tiles.openfreemap.org/planet/old/10/1/2.pbf", new Response("saved"));
  });

  // O TileJSON muda a cada publicação do provedor: com rede, a cópia salva não pode prevalecer.
  const tileJson = await page.evaluate(async () => {
    const url = "https://tiles.openfreemap.org/planet/latest";
    await (await caches.open("nexus-map-tiles-v1")).put(url, new Response('{"tiles":["antigo"]}'));
    return (await fetch(url)).text();
  });
  assert.ok(tileJson.includes("planet/v1/"), "o service worker devolveu um TileJSON antigo");
  pass("com rede, o TileJSON é atualizado em vez de vir do cache");

  await stopServer();
  await context.unroute(`${app}/api/catalog`);
  offline = true;
  await context.setOffline(true);
  const remote = [];
  const watch = (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== app) remote.push(url.href);
  };
  context.on("request", watch);
  await page.reload();
  await page.locator('[data-map-source="local"] canvas').waitFor();
  await page.waitForTimeout(4000);
  const screenshot = await page.screenshot({ path: process.env.OFFLINE_TEST_SCREENSHOT || undefined });
  const water = await page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - 169) < 4 && Math.abs(pixels[i + 1] - 213) < 4 && Math.abs(pixels[i + 2] - 232) < 4) count++;
    }
    return count / (pixels.length / 4);
  }, screenshot.toString("base64"));
  assert.ok(water > 0.2, `tiles locais não foram desenhados (água em ${(water * 100).toFixed(1)}% da tela)`);
  assert.deepEqual(remote, [], "o modo offline fez requisições remotas");
  pass(`sem servidor e sem rede: app abre e desenha o PMTiles (${Math.round(water * 100)}% da tela), sem requisições remotas`);
  context.off("request", watch);

  const fallback = await page.evaluate(async () => (await fetch("https://tiles.openfreemap.org/planet/new/10/1/2.pbf")).text());
  assert.equal(fallback, "saved");
  pass("tile salvo continua legível quando o provedor muda a versão no caminho");

  await page.goto(`${app}/offline`);
  catalog.packages.find((p) => p.id === "br-sul").status = "available";
  offline = false;
  await context.setOffline(false);
  await startServer();
  await context.route(`${app}/api/catalog`, (route) => route.fulfill(json(catalog)));
  await page.reload();
  await card.getByRole("button", { name: "Remover" }).click();
  await page.getByText("removido deste aparelho").waitFor();
  assert.deepEqual(await stored(), { files: {}, records: [] });
  pass("remoção apaga o arquivo e o registro");

  cdnMode = "corrupt";
  await card.getByRole("button", { name: "Baixar mapa offline" }).click();
  await page.getByText("não conferem").waitFor();
  assert.deepEqual(await stored(), { files: {}, records: [] });
  pass("checksum errado é descartado");

  await page.goto(app);
  await page.locator('[data-map-source="online"]').waitFor();
  pass("sem pacote, o mapa volta às fontes online");
  assert.deepEqual(errors, [], "erros de página");
}

try {
  await run();
} finally {
  await browser?.close();
  upstream.close();
  upstream.closeAllConnections();
  await stopServer();
}
