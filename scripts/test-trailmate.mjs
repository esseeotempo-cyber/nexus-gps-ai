import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, createReadStream } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright";

const root = process.cwd();
const output = resolve(root, ".trailmate-test-build");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const appPort = Number(process.env.TRAILMATE_TEST_PORT || 3100);
const appUrl = "http://127.0.0.1:" + appPort;
let appProcess;
let browser;
let fixtureServer;

function log(message) { process.stdout.write(message + "\n"); }
function fail(message) { throw new Error(message); }

async function waitForApp() {
  appProcess = spawn(npm, ["run", "start"], { cwd: root, stdio: "ignore", env: { ...process.env, PORT: String(appPort), DATABASE_URL: "" } });
  for (let attempt = 0; attempt < 45; attempt++) {
    if (appProcess.exitCode !== null) fail("Next.js encerrou antes de iniciar.");
    try {
      const response = await fetch(appUrl + "/health");
      if (response.ok) return;
    } catch { /* aguarda o servidor */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  fail("Next.js não respondeu ao healthcheck na porta " + appPort + ".");
}

async function run() {
  execFileSync(process.execPath, [
    "node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "ES2022",
    "--moduleResolution", "bundler", "--lib", "ES2022,DOM", "--strict", "--skipLibCheck",
    "--rootDir", "src/lib", "--outDir", output, "src/lib/trailmate/index.ts"
  ], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [
    "node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "ES2022",
    "--moduleResolution", "bundler", "--lib", "ES2022,DOM", "--strict", "--skipLibCheck",
    "--rootDir", "src/lib/client", "--outDir", output, "src/lib/client/radarAlerts.ts"
  ], { cwd: root, stdio: "inherit" });

  const worldSource = await readFile(resolve(root, "src/lib/client/world.ts"), "utf8");
  if (!/shadowMap\.enabled\s*=\s*true/.test(worldSource) || !/PCFSoftShadowMap/.test(worldSource) || !/mesh\.castShadow\s*=\s*building/.test(worldSource) || !/ground\.receiveShadow\s*=\s*true/.test(worldSource)) {
    fail("Configuração de sombras dinâmicas 3D incompleta.");
  }
  log("PASS Sombras dinâmicas: mapa PCF suave, extrusões emissoras e solo receptor");
  fixtureServer = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(await readFile(resolve(root, "scripts/trailmate-test.html")));
      return;
    }
    if (url.pathname.startsWith("/compiled/")) {
      const relative = decodeURIComponent(url.pathname.slice("/compiled/".length));
      const file = resolve(output, relative);
      if (!file.startsWith(output + sep) || !existsSync(file)) {
        res.writeHead(404); res.end("not found"); return;
      }
      res.writeHead(200, { "content-type": extname(file) === ".js" ? "text/javascript; charset=utf-8" : "application/octet-stream" });
      createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404); res.end("not found");
  });
  fixtureServer.listen(0, "127.0.0.1");
  await once(fixtureServer, "listening");
  const address = fixtureServer.address();
  const fixtureUrl = "http://127.0.0.1:" + address.port;

  browser = await chromium.launch({ headless: true });
  const modulePage = await browser.newPage();
  await modulePage.goto(fixtureUrl);
  await modulePage.waitForFunction(() => Boolean(window.TrailMate));

  const moduleResults = await modulePage.evaluate(async () => {
    const T = window.TrailMate;
    const R = window.RadarAlerts;
    const results = [];
    async function check(name, action) {
      try { await action(); results.push({ name, ok: true }); }
      catch (error) { results.push({ name, ok: false, error: String(error?.stack || error) }); }
    }
    const assert = (condition, message) => { if (!condition) throw new Error(message); };
    await check("Alertas de radar em GPS e simulação", () => {
      assert(R.shouldMonitorRadarAlerts({ mode: "gps", status: "active", gpsStale: false }), "GPS ativo deve monitorar");
      assert(!R.shouldMonitorRadarAlerts({ mode: "gps", status: "active", gpsStale: true }), "GPS obsoleto não deve monitorar");
      assert(R.shouldMonitorRadarAlerts({ mode: "simulation", status: "active", gpsStale: true }), "simulação não pode depender do GPS real");
      assert(!R.shouldMonitorRadarAlerts({ mode: "simulation", status: "waiting", gpsStale: false }), "simulação aguardando não deve alertar");
      assert(!R.shouldMonitorRadarAlerts({ mode: "simulation", status: "arrived", gpsStale: false }), "simulação encerrada não deve alertar");
    });
    await check("Limiares TTS de radar, excesso de velocidade e deduplicação", () => {
      const seen = new Set();
      const radar = [{ id: "radar-1", at: 1000, maxspeed: "80" }];
      const at1000 = R.collectRadarAlertEvents({ mode: "simulation", status: "active", gpsStale: true, at: 0, speedKmh: 80 }, radar, seen);
      const at500 = R.collectRadarAlertEvents({ mode: "simulation", status: "active", gpsStale: true, at: 500, speedKmh: 80 }, radar, seen);
      const at200 = R.collectRadarAlertEvents({ mode: "simulation", status: "active", gpsStale: true, at: 800, speedKmh: 84 }, radar, seen);
      const repeated = R.collectRadarAlertEvents({ mode: "simulation", status: "active", gpsStale: true, at: 800, speedKmh: 84 }, radar, seen);
      assert(at1000.some((event) => event.message.includes("um quilômetro")), "aviso de 1.000 m ausente");
      assert(at500.some((event) => event.message.includes("quinhentos metros")), "aviso de 500 m ausente");
      assert(at200.some((event) => event.message.includes("duzentos metros")), "aviso de 200 m ausente");
      assert(at200.some((event) => event.priority === "guide" && event.message.includes("limite de 80")), "alerta de excesso ausente");
      assert(repeated.length === 0, "alertas repetidos não foram deduplicados");
      const belowLimit = R.collectRadarAlertEvents({ mode: "simulation", status: "active", gpsStale: true, at: 1800, speedKmh: 82 }, [{ id: "radar-2", at: 2000, maxspeed: "80" }], new Set());
      assert(!belowLimit.some((event) => event.priority === "guide"), "alerta de excesso disparou abaixo da tolerância");
      const staleGps = R.collectRadarAlertEvents({ mode: "gps", status: "active", gpsStale: true, at: 800, speedKmh: 90 }, radar, new Set());
      assert(staleGps.length === 0, "GPS real obsoleto não foi bloqueado");
    });
    await check("Distância geográfica e estatísticas", () => {
      const points = [
        { lat: 0, lon: 0, elevationM: 100, time: "2026-01-01T00:00:00.000Z" },
        { lat: 0.001, lon: 0, elevationM: 115, time: "2026-01-01T00:01:00.000Z" }
      ];
      const distance = T.distanceMeters(points[0], points[1]);
      const stats = T.calculateTrailStats(points);
      assert(distance > 110 && distance < 112, "distância fora da faixa: " + distance);
      assert(stats.distanceM > 110 && stats.elevationGainM === 15 && stats.durationS === 60, JSON.stringify(stats));
      assert(Math.abs(stats.averageSpeedKmh - 6.67) < 0.1, "velocidade média incorreta");
    });
    await check("GPX 1.1 exportação, importação e escape XML", () => {
      const points = [{ lat: -28.68, lon: -49.37, elevationM: 42, time: "2026-01-01T10:00:00.000Z" },
        { lat: -28.679, lon: -49.37, elevationM: 47, time: "2026-01-01T10:01:00.000Z" }];
      const waypoints = [{ ...points[0], id: "w1", name: "Ponto & trilha", description: "Teste <GPX>", createdAt: "2026-01-01T10:00:00.000Z" }];
      const xml = T.createGpx("Trilha <SC>", points, waypoints);
      const parsed = T.parseGpx(xml);
      assert(parsed.points.length === 2 && parsed.waypoints.length === 1, "quantidade de pontos/waypoints incorreta");
      assert(parsed.name === "Trilha <SC>" && parsed.waypoints[0].name === "Ponto & trilha", "texto XML não foi preservado");
      assert(parsed.waypoints[0].description === "Teste <GPX>", "descrição XML não foi preservada");
    });
    await check("GPX rejeita coordenadas ausentes e inválidas", () => {
      const malformed = '<gpx version="1.1"><trk><trkseg><trkpt lat="0"><ele>1</ele></trkpt></trkseg></trk></gpx>';
      let parseRejected = false, exportRejected = false;
      try { T.parseGpx(malformed); } catch { parseRejected = true; }
      try { T.createGpx("inválido", [{ lat: 91, lon: 0 }]); } catch { exportRejected = true; }
      assert(parseRejected && exportRejected, "GPX malformado foi aceito");
    });
    await check("Gravador adaptativo e pausa automática", () => {
      const policy = new T.AdaptiveLoggerPolicy("car");
      const distance = T.distanceMeters;
      const first = policy.evaluate({ lat: 0, lon: 0, speedKmh: 40, timestampMs: 100000 }, distance);
      const tooSoon = policy.evaluate({ lat: 0, lon: 0.0003, speedKmh: 40, timestampMs: 105000 }, distance);
      const second = policy.evaluate({ lat: 0, lon: 0.0003, speedKmh: 40, timestampMs: 130000 }, distance);
      policy.evaluate({ lat: 0, lon: 0.0003, speedKmh: 0, timestampMs: 131000 }, distance);
      const paused = policy.evaluate({ lat: 0, lon: 0.0003, speedKmh: 0, timestampMs: 161001 }, distance);
      const resumed = policy.evaluate({ lat: 0, lon: 0.0006, speedKmh: 30, timestampMs: 162000 }, distance);
      assert(first.shouldRecord && tooSoon.reason === "too-soon" && second.shouldRecord, "amostragem adaptativa incorreta");
      assert(paused.paused && paused.reason === "auto-pause" && resumed.shouldRecord, "pausa/retomada automática incorreta");
    });
    await check("TrailRecorder grava e calcula estatísticas", () => {
      const recorder = new T.TrailRecorder("car");
      recorder.start(1000);
      const first = recorder.addAdaptiveFix({ lat: 0, lon: 0 }, 40, 1000);
      const second = recorder.addAdaptiveFix({ lat: 0, lon: 0.0003 }, 40, 30000);
      recorder.stop(31000);
      const points = recorder.getTrack(), stats = recorder.getStats();
      assert(first.shouldRecord && second.shouldRecord && points.length === 2, "gravador não registrou dois pontos");
      assert(stats.distanceM > 30 && stats.durationS === 29, JSON.stringify(stats));
      assert(!recorder.isRecording, "gravador não parou");
    });
    await check("Correspondência de rota, fora de trilha e reentrada", () => {
      const track = [{ lat: 0, lon: 0 }, { lat: 0, lon: 0.01 }];
      const match = T.matchPositionToTrack({ lat: 0.0002, lon: 0.005 }, track);
      assert(match && match.crossTrackM < 30, "posição não foi projetada na trilha");
      assert(!T.isOffTrack(match, 30) && T.isOffTrack(match, 10), "limiar de fora de trilha incorreto");
      assert(T.findRejoinPoint({ lat: 0.0002, lon: 0.005 }, track, 0, 30), "ponto de reentrada não encontrado");
      assert(T.matchPositionToTrack({ lat: 95, lon: 0 }, track) === null, "coordenada inválida foi aceita");
    });
    await check("Análise de subida", () => {
      const climbs = T.analyzeClimbs([{ lat: 0, lon: 0, elevationM: 100 }, { lat: 0, lon: 0.006, elevationM: 130 }]);
      assert(climbs.length === 1 && climbs[0].elevationGainM === 30 && climbs[0].averageGradePct > 3, JSON.stringify(climbs));
    });
    await check("Waypoints: criar, listar e excluir no armazenamento local", () => {
      const key = "nexus-trailmate-waypoints-v1";
      localStorage.removeItem(key);
      const point = T.saveWaypoint(localStorage, { lat: -28.68, lon: -49.37, name: "Teste automatizado" });
      assert(T.readWaypoints(localStorage).some((item) => item.id === point.id), "waypoint não foi persistido");
      T.deleteWaypoint(localStorage, point.id);
      assert(!T.readWaypoints(localStorage).some((item) => item.id === point.id), "waypoint não foi excluído");
    });
    await check("IndexedDB: salvar, consultar, listar e excluir trilha", async () => {
      const id = "ci-" + crypto.randomUUID();
      const now = new Date().toISOString();
      const track = { id, name: "Teste IndexedDB", createdAt: now, updatedAt: now, points: [{ lat: 0, lon: 0 }, { lat: 0.001, lon: 0 }], gpx: "<gpx/>" };
      await T.saveTrack(track);
      const saved = await T.getTrack(id);
      const summaries = await T.listTracks();
      assert(saved?.name === track.name && summaries.some((item) => item.id === id && item.pointCount === 2), "trilha não foi persistida/consultada");
      await T.deleteTrack(id);
      assert(!(await T.getTrack(id)), "trilha não foi excluída");
    });
    await check("IndexedDB: salvar, listar, carregar e excluir rota offline", async () => {
      const id = "offline-route-" + crypto.randomUUID();
      const now = new Date().toISOString();
      const route = {
        id: "route-test", provider: "OSRM", via: "Teste", coords: [[-49.37, -28.68], [-49.36, -28.67]],
        distance: 1400, duration: 180, delay: 0,
        steps: [{ kind: "depart", dir: "straight", name: "Rua de teste", ref: "", at: 0 },
          { kind: "arrive", dir: "straight", name: "Destino", ref: "", at: 1400 }],
        spans: null, curves: [], incidents: [], tollKm: null, unpavedKm: null, score: 100, factors: [], tags: []
      };
      const stored = {
        id, name: "Origem → Destino", savedAt: now,
        origin: { id: "o", name: "Origem", lat: -28.68, lng: -49.37 },
        destination: { id: "d", name: "Destino", lat: -28.67, lng: -49.36 },
        stops: [], route, preferences: { profile: "balanced", avoidTolls: false, avoidHighways: false }
      };
      await T.saveOfflineRoute(stored);
      const loaded = await T.getOfflineRoute(id);
      const summaries = await T.listOfflineRoutes();
      assert(loaded?.route.coords.length === 2 && loaded.destination.name === "Destino", "rota completa não foi persistida");
      assert(summaries.some((item) => item.id === id && item.pointCount === 2 && item.distanceM === 1400), "resumo da rota não foi listado");
      await T.deleteOfflineRoute(id);
      assert(!(await T.getOfflineRoute(id)), "rota não foi excluída");
    });
    await check("Bússola: orientação e normalização", async () => {
      assert(T.normalizeHeading(-90) === 270, "normalização angular incorreta");
      const reading = T.compassReading({ alpha: 90, beta: 0, gamma: 0 });
      assert(reading?.headingDegrees === 270, "leitura DeviceOrientation incorreta");
      const permission = await T.requestCompassPermission();
      assert(["granted", "not-required", "denied"].includes(permission), "resposta de permissão inesperada");
    });
    return results;
  });

  for (const result of moduleResults) log((result.ok ? "PASS " : "FAIL ") + result.name + (result.error ? "\n" + result.error : ""));
  const failed = moduleResults.filter((result) => !result.ok);
  if (failed.length) fail(failed.length + " teste(s) Trail Mate falharam.");

  await waitForApp();
  const uiPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  uiPage.on("pageerror", (error) => errors.push(String(error)));
  await uiPage.goto(appUrl + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
  const panel = uiPage.locator('section[aria-label="Trail Mate"]');
  await panel.waitFor({ state: "visible", timeout: 30000 });
  const saveOfflineButton = panel.getByRole("button", { name: "Salvar rota para usar sem Internet" });
  if (await saveOfflineButton.count() !== 1 || !(await saveOfflineButton.isDisabled())) fail("O controle de salvar rota offline deve aparecer e ficar desabilitado sem uma rota calculada.");
  await panel.locator('select[aria-label="Perfil de gravação da trilha"]').selectOption("bike");
  const profile = await panel.locator('select[aria-label="Perfil de gravação da trilha"]').inputValue();
  if (profile !== "bike") fail("A interface não aplicou o perfil bicicleta.");

  const gpx = '<?xml version="1.0"?><gpx version="1.1" creator="CI" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="-28.68" lon="-49.37"><name>Waypoint CI</name></wpt><trk><name>Trilha CI</name><trkseg><trkpt lat="-28.68" lon="-49.37"/><trkpt lat="-28.679" lon="-49.37"/></trkseg></trk></gpx>';
  await panel.locator('input[type="file"]').setInputFiles({ name: "trailmate-ci.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
  await uiPage.getByText(/GPX importado: 2 pontos de trilha e 1 waypoints/).waitFor({ state: "visible", timeout: 15000 });
  await panel.getByText("Waypoint CI").first().waitFor({ state: "visible", timeout: 10000 });
  const [download] = await Promise.all([uiPage.waitForEvent("download"), panel.getByRole("button", { name: "Exportar GPX" }).click()]);
  const downloadStream = await download.createReadStream();
  const downloadChunks = [];
  for await (const chunk of downloadStream) downloadChunks.push(chunk);
  const exportedGpx = Buffer.concat(downloadChunks).toString("utf8");
  if (!exportedGpx.includes("Waypoint CI") || !exportedGpx.includes("<trkpt")) fail("A exportação pela interface não preservou a trilha e o waypoint importados.");
  if (errors.length) fail("Erros JavaScript na interface: " + errors.join(" | "));
  log("PASS Interface principal: painel, perfil de gravação e importação GPX com waypoint");
  await uiPage.close();
}

try {
  await run();
  log("RESULTADO: todos os testes Trail Mate passaram.");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (fixtureServer) fixtureServer.close();
  if (appProcess && appProcess.exitCode === null) appProcess.kill("SIGTERM");
}