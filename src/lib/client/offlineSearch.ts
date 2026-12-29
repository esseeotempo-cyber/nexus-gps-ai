import { distance } from "@/lib/geo";
import type { OfflineCatalog, OfflinePackage } from "@/lib/catalog";
import type { LngLat, PlaceHit } from "@/lib/types";

type SearchEntry = PlaceHit & { aliases?: string[] };
type SearchIndex = { schemaVersion: number; packageId: string; entries: SearchEntry[] };

const indexCache = new Map<string, Promise<SearchEntry[]>>();
const installedKey = (pkg: OfflinePackage) => `nexus-offline:${pkg.id}:${pkg.version}`;
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();

function isInstalled(pkg: OfflinePackage) {
  try {
    return localStorage.getItem(installedKey(pkg)) === "1";
  } catch {
    return false;
  }
}

export function isOfflinePackageInstalled(pkg: OfflinePackage) {
  return isInstalled(pkg);
}

async function parseIndex(url: string, packageId: string): Promise<SearchEntry[]> {
  let pending = indexCache.get(url);
  if (!pending) {
    pending = (async () => {
      // Lê o pacote salvo direto do cache: funciona também para arquivos vindos de CDN.
      const response = (await caches.match(new URL(url, window.location.origin).href)) ?? (await fetch(url));
      if (!response.ok) throw new Error(`Índice offline respondeu ${response.status}.`);
      const bytes = await response.arrayBuffer();
      let text = new TextDecoder().decode(bytes);
      if (!text.trimStart().startsWith("{") && !text.trimStart().startsWith("[")) {
        if (typeof DecompressionStream === "undefined") throw new Error("Este navegador não descompacta o índice offline.");
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        text = await new Response(stream).text();
      }
      const raw = JSON.parse(text) as SearchIndex | SearchEntry[];
      const entries = Array.isArray(raw) ? raw : raw.schemaVersion === 1 && raw.packageId === packageId ? raw.entries : [];
      if (!Array.isArray(entries)) throw new Error("Formato de índice offline inválido.");
      return entries.filter((item): item is SearchEntry =>
        Boolean(item && typeof item.id === "string" && typeof item.name === "string" &&
          typeof item.detail === "string" && Number.isFinite(item.lat) && Number.isFinite(item.lng)),
      );
    })();
    indexCache.set(url, pending);
  }
  try {
    return await pending;
  } catch (error) {
    indexCache.delete(url);
    throw error;
  }
}

/** null significa que não há um índice OSM instalado para buscar sem rede. */
export async function searchOfflinePlaces(query: string, near?: LngLat): Promise<PlaceHit[] | null> {
  if (!("caches" in window)) return null;
  let catalog: OfflineCatalog;
  try {
    const response = await fetch("/api/catalog");
    if (!response.ok) return null;
    catalog = (await response.json()) as OfflineCatalog;
  } catch {
    return null;
  }

  const packages = catalog.packages.filter((pkg) => pkg.status === "available" && pkg.files.searchIndex && isInstalled(pkg));
  if (!packages.length) return null;
  const needle = normalize(query);
  const words = needle.split(/\s+/).filter(Boolean);
  const found: SearchEntry[] = [];
  for (const pkg of packages) {
    const file = pkg.files.searchIndex;
    if (file) found.push(...await parseIndex(file.url, pkg.id));
  }
  const rank = (entry: SearchEntry) => {
    const text = normalize([entry.name, entry.detail, ...(entry.aliases ?? [])].join(" "));
    if (!words.every((word) => text.includes(word))) return null;
    const exact = normalize(entry.name) === needle;
    const starts = normalize(entry.name).startsWith(needle);
    const proximity = near ? distance(near, [entry.lng, entry.lat]) : 0;
    return (exact ? 0 : starts ? 1 : 2) * 100000 + proximity;
  };
  return found
    .map((entry) => ({ entry, score: rank(entry) }))
    .filter((item): item is { entry: SearchEntry; score: number } => item.score !== null)
    .sort((a, b) => a.score - b.score)
    .slice(0, 10)
    .map(({ entry }) => ({ id: entry.id, name: entry.name, detail: entry.detail, lat: entry.lat, lng: entry.lng, category: entry.category }));
}

export function markOfflinePackageInstalled(pkg: OfflinePackage) {
  localStorage.setItem(installedKey(pkg), "1");
}

export function unmarkOfflinePackageInstalled(pkg: OfflinePackage) {
  localStorage.removeItem(installedKey(pkg));
  if (pkg.files.searchIndex) indexCache.delete(pkg.files.searchIndex.url);
}
