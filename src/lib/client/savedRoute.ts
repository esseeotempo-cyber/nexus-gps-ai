import type { LngLat, PlaceHit, RouteOption, SpeedCamera } from "@/lib/types";
import type { Settings } from "@/lib/settings";

/**
 * Rota salva no aparelho (IndexedDB) para continuar navegando sem internet:
 * geometria/manobras/curvas completas, paradas, configurações e radares.
 * Os tiles do mapa ao longo da rota vão para a mesma cache do service worker
 * ("nexus-map-tiles-v1"), que já serve cache-first sem rede.
 */
export type SavedRoute = {
  version: 1;
  savedAt: string;
  origin: PlaceHit;
  destination: PlaceHit;
  stops: PlaceHit[];
  route: RouteOption;
  speedCameras: SpeedCamera[];
  settings: Pick<Settings, "avoidTolls" | "avoidHighways" | "avoidUnpaved" | "profile" | "view" | "voice">;
};

const DB_NAME = "nexus-saved-route";
const STORE = "kv";
const KEY = "current";
export const MAP_TILE_CACHE = "nexus-map-tiles-v1";
const TILEJSON_URL = "https://tiles.openfreemap.org/planet";
const MAX_TILES = 3000;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("Armazenamento indisponível neste aparelho."));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir o armazenamento."));
  });
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = run(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Falha no armazenamento."));
        transaction.oncomplete = () => db.close();
        transaction.onerror = () => db.close();
      }),
  );
}

export async function saveRouteOffline(saved: SavedRoute): Promise<void> {
  await tx("readwrite", (store) => store.put(saved, KEY));
  // Pede armazenamento persistente para o navegador não apagar a rota salva.
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* sem persistência garantida: segue mesmo assim */
  }
}

export async function loadSavedRoute(): Promise<SavedRoute | null> {
  try {
    const value = await tx<SavedRoute | undefined>("readonly", (store) => store.get(KEY));
    if (!value || value.version !== 1 || !value.route?.coords?.length || !value.destination) return null;
    return value;
  } catch {
    return null;
  }
}

export async function clearSavedRoute(): Promise<void> {
  await tx("readwrite", (store) => store.delete(KEY));
}

/* ------------------------- Tiles do corredor da rota ------------------------ */

const tileX = (lng: number, z: number) => Math.floor(((lng + 180) / 360) * 2 ** z);
const tileY = (lat: number, z: number) => {
  const rad = (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z);
};

function haversineM(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(h));
}

/** Amostra pontos ao longo da rota a cada `stepM` metros (inclui extremos). */
function sampleAlong(coords: LngLat[], stepM: number): LngLat[] {
  if (coords.length < 2) return coords;
  const points: LngLat[] = [coords[0]];
  let carried = 0;
  for (let i = 1; i < coords.length; i++) {
    let from = coords[i - 1];
    let segment = haversineM(from, coords[i]);
    while (carried + segment >= stepM) {
      const need = stepM - carried;
      const t = segment === 0 ? 0 : need / segment;
      const point: LngLat = [from[0] + (coords[i][0] - from[0]) * t, from[1] + (coords[i][1] - from[1]) * t];
      points.push(point);
      from = point;
      segment = haversineM(from, coords[i]);
      carried = 0;
    }
    carried += segment;
  }
  points.push(coords[coords.length - 1]);
  return points;
}

/**
 * Conjunto de tiles (z/x/y) do corredor da rota. O provedor vetorial publica
 * até o zoom 14 (o mapa faz overzoom acima disso), então baixamos 10–14 com
 * vizinhança nos zooms altos. Rotas longas reduzem a vizinhança para caber
 * no limite de tiles sem travar o aparelho.
 */
export function routeTileKeys(coords: LngLat[]): Set<string> {
  const plans: { zooms: [number, number, number][] }[] = [
    // [zoom, passo de amostragem (m), raio de vizinhança em tiles]
    { zooms: [[10, 8000, 1], [11, 6000, 1], [12, 4000, 1], [13, 1500, 1], [14, 700, 1]] },
    { zooms: [[10, 8000, 0], [11, 6000, 0], [12, 4000, 1], [13, 1500, 1], [14, 700, 0]] },
    { zooms: [[11, 8000, 0], [12, 5000, 0], [13, 2000, 0], [14, 900, 0]] },
    { zooms: [[12, 6000, 0], [13, 3000, 0], [14, 1400, 0]] },
  ];
  for (const plan of plans) {
    const keys = new Set<string>();
    for (const [z, step, radius] of plan.zooms) {
      for (const [lng, lat] of sampleAlong(coords, step)) {
        const cx = tileX(lng, z);
        const cy = tileY(lat, z);
        for (let dx = -radius; dx <= radius; dx++)
          for (let dy = -radius; dy <= radius; dy++) keys.add(`${z}/${cx + dx}/${cy + dy}`);
      }
      if (keys.size > MAX_TILES) break;
    }
    if (keys.size <= MAX_TILES) return keys;
  }
  // Rota continental: fica só com o zoom 14 amostrado espaçado, cortado no limite.
  const keys = new Set<string>();
  for (const [lng, lat] of sampleAlong(coords, 2000)) {
    keys.add(`14/${tileX(lng, 14)}/${tileY(lat, 14)}`);
    if (keys.size >= MAX_TILES) break;
  }
  return keys;
}

export type TileDownloadResult = { total: number; downloaded: number; failed: number };

/**
 * Baixa os tiles do corredor para a cache do service worker, em segundo plano
 * e com progresso. Falhas individuais não abortam o restante.
 */
export async function downloadRouteTiles(
  coords: LngLat[],
  onProgress?: (done: number, total: number) => void,
): Promise<TileDownloadResult> {
  if (typeof caches === "undefined") return { total: 0, downloaded: 0, failed: 0 };
  const metadataResponse = await fetch(TILEJSON_URL);
  if (!metadataResponse.ok) throw new Error("Não foi possível acessar o serviço de mapas.");
  const metadataCopy = metadataResponse.clone();
  const metadata = (await metadataResponse.json()) as { tiles?: string[] };
  const template = metadata.tiles?.[0];
  if (!template) throw new Error("O provedor não informou os endereços dos mapas.");

  const cache = await caches.open(MAP_TILE_CACHE);
  await cache.put(TILEJSON_URL, metadataCopy);

  const urls = [...routeTileKeys(coords)].map((key) => {
    const [z, x, y] = key.split("/");
    return template.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  });
  // Fontes dos rótulos do mapa (mesmas faixas do precache do service worker).
  for (const range of ["0-255", "256-511", "8192-8447"])
    urls.push(`https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/${range}.pbf`);

  let done = 0;
  let failed = 0;
  let lastReport = 0;
  const queue = [...urls];
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const url = queue.shift();
      if (!url) return;
      try {
        if (!(await cache.match(url, { ignoreVary: true }))) {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          await cache.put(url, response);
        }
      } catch {
        failed++;
      }
      done++;
      if (onProgress && (done === urls.length || done - lastReport >= 25)) {
        lastReport = done;
        onProgress(done, urls.length);
      }
    }
  });
  await Promise.all(workers);
  return { total: urls.length, downloaded: done - failed, failed };
}

/* ----------------------- Lista de rotas salvas ----------------------- */

export type SavedRouteEntry = SavedRoute & { id: string; name: string };
const LIST_KEY = "list";

export async function loadSavedRoutes(): Promise<SavedRouteEntry[]> {
  try {
    const value = await tx<SavedRouteEntry[] | undefined>("readonly", (store) => store.get(LIST_KEY));
    return Array.isArray(value) ? value.filter((r) => r?.route?.coords?.length) : [];
  } catch {
    return [];
  }
}

export async function saveRouteToList(saved: SavedRoute): Promise<SavedRouteEntry[]> {
  const list = await loadSavedRoutes();
  const name = `${saved.origin.name} → ${saved.destination.name}`;
  const entry: SavedRouteEntry = { ...saved, id: `rota-${Date.now()}`, name };
  const next = [entry, ...list.filter((r) => r.name !== name)].slice(0, 20);
  await tx("readwrite", (store) => store.put(next, LIST_KEY));
  return next;
}

export async function deleteSavedRouteFromList(id: string): Promise<SavedRouteEntry[]> {
  const next = (await loadSavedRoutes()).filter((r) => r.id !== id);
  await tx("readwrite", (store) => store.put(next, LIST_KEY));
  return next;
}
