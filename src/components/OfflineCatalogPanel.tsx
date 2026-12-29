"use client";

import { useEffect, useState } from "react";
import { catalogSchema, type OfflineCatalog, type OfflinePackage } from "@/lib/catalog";
import { isOfflinePackageInstalled, markOfflinePackageInstalled, unmarkOfflinePackageInstalled } from "@/lib/client/offlineSearch";
import {
  deleteInstalled, downloadMapFile, listInstalled, MAP_UPDATED_EVENT, partialSize, pruneMapFiles, saveInstalled,
  type InstalledPackage,
} from "@/lib/client/offlineStore";

const CACHE_NAME = "nexus-osm-packages-v1";
const absoluteUrl = (url: string) => new URL(url, window.location.origin).href;
// O PMTiles vai direto para o OPFS; os demais arquivos ficam no Cache Storage.
const cachedFiles = (pkg: OfflinePackage) => [pkg.files.searchIndex, pkg.files.routingGraph].filter((file) => file !== null);
const formatBytes = (value: number | null) => {
  if (!value) return "Tamanho ainda não publicado";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} GB`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)} KB`;
  return `${value} bytes`;
};

async function hash(buffer: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const CAPABILITIES = [
  ["mapTiles", "Mapa"],
  ["searchIndex", "Busca"],
  ["routingGraph", "Rotas"],
] as const;

export default function OfflineCatalogPanel() {
  const [catalog, setCatalog] = useState<OfflineCatalog | null>(null);
  const [installed, setInstalled] = useState<InstalledPackage[]>([]);
  const [partial, setPartial] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        let response = await fetch("/api/catalog");
        if (!response.ok) response = await fetch("/catalog/manifest.json");
        const parsed = catalogSchema.safeParse(await response.json());
        if (!parsed.success) throw new Error("O catálogo recebido está inválido.");
        if (active) {
          setCatalog(parsed.data);
          const records = await listInstalled().catch(() => []);
          const sizes: Record<string, number> = {};
          for (const pkg of parsed.data.packages) {
            const tiles = pkg.files.mapTiles;
            if (tiles && !records.some((r) => r.mapTilesSha256 === tiles.sha256)) sizes[pkg.id] = await partialSize(tiles.sha256);
          }
          if (active) {
            setInstalled(records);
            setPartial(sizes);
          }
        }
      } catch {
        if (active) setMessage("Não foi possível carregar o catálogo. Conecte-se à internet e tente novamente.");
      }
    };
    void load();
    return () => { active = false; };
  }, []);

  const install = async (pkg: OfflinePackage) => {
    if (pkg.status !== "available") return;
    setBusy(pkg.id);
    setMessage("");
    const files = cachedFiles(pkg);
    const tiles = pkg.files.mapTiles;
    const written: string[] = [];
    try {
      const cache = await caches.open(CACHE_NAME);
      if (tiles) {
        await pruneMapFiles([tiles.sha256]);
        setMessage(`Baixando ${pkg.name}: preparando o mapa…`);
        let shown = -1;
        await downloadMapFile(tiles, (received) => {
          const percent = Math.floor((received / tiles.sizeBytes) * 100);
          if (percent !== shown) setMessage(`Baixando mapa de ${pkg.name}: ${(shown = percent)}%`);
        });
      }
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        const url = absoluteUrl(file.url);
        setMessage(`Baixando ${pkg.name}: 0% · arquivo ${index + 1} de ${files.length}`);
        const response = await fetch(file.url, { cache: "no-store" });
        if (!response.ok) throw new Error(`O CDN respondeu ${response.status} ao baixar um arquivo OSM.`);
        let bytes: ArrayBuffer;
        if (response.body) {
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            if (!part.value) continue;
            chunks.push(part.value);
            received += part.value.byteLength;
            const percent = file.sizeBytes ? Math.min(100, Math.round((received / file.sizeBytes) * 100)) : 0;
            setMessage(`Baixando ${pkg.name}: ${percent}% · arquivo ${index + 1} de ${files.length}`);
          }
          const joined = new Uint8Array(received);
          let offset = 0;
          for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
          bytes = joined.buffer;
        } else {
          bytes = await response.arrayBuffer();
        }
        if (bytes.byteLength !== file.sizeBytes) throw new Error("O tamanho do pacote não confere com o catálogo.");
        if ((await hash(bytes)).toLowerCase() !== file.sha256.toLowerCase()) throw new Error("O checksum SHA-256 não confere. Pacote descartado.");
        const headers = new Headers(response.headers);
        headers.set("X-Nexus-Package-SHA256", file.sha256);
        await cache.put(url, new Response(bytes, { status: 200, headers }));
        written.push(url);
      }
      await saveInstalled({
        id: pkg.id, version: pkg.version, sha256: pkg.sha256,
        mapTilesSha256: tiles?.sha256 ?? null, mapTilesSize: tiles?.sizeBytes ?? null,
      });
      if (pkg.files.searchIndex) markOfflinePackageInstalled(pkg);
      setInstalled(await listInstalled());
      setPartial((sizes) => ({ ...sizes, [pkg.id]: 0 }));
      window.dispatchEvent(new Event(MAP_UPDATED_EVENT));
      await pruneMapFiles();
      setMessage(`${pkg.name} salvo neste aparelho (${[tiles && "mapa", pkg.files.searchIndex && "busca"].filter(Boolean).join(" e ")}). Rotas sem internet não estão incluídas.`);
    } catch (error) {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(written.map((url) => cache.delete(url)));
      if (tiles) {
        const size = await partialSize(tiles.sha256);
        setPartial((sizes) => ({ ...sizes, [pkg.id]: size }));
      }
      setMessage(error instanceof Error ? error.message : "Não foi possível instalar o pacote offline.");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (pkg: OfflinePackage) => {
    setBusy(pkg.id);
    try {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(cachedFiles(pkg).map((file) => cache.delete(absoluteUrl(file.url))));
      await deleteInstalled(pkg.id);
      unmarkOfflinePackageInstalled(pkg);
      // Primeiro o mapa larga o arquivo, depois ele é apagado.
      window.dispatchEvent(new Event(MAP_UPDATED_EVENT));
      await pruneMapFiles();
      setInstalled(await listInstalled());
      setPartial((sizes) => ({ ...sizes, [pkg.id]: 0 }));
      setMessage(`${pkg.name} removido deste aparelho.`);
    } catch {
      setMessage("Não foi possível remover o pacote. Tente novamente.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mx-auto w-full max-w-3xl space-y-5 px-5 py-8">
      <header>
        <p className="text-sm font-bold uppercase tracking-widest text-route">Painel NEXUS · dados abertos</p>
        <h1 className="mt-2 text-3xl font-extrabold">Pacotes offline da Região Sul</h1>
        <p className="mt-2 text-muted">Cada pacote informa o que traz: <strong>Mapa</strong> (ver ruas sem internet), <strong>Busca</strong> (achar lugares) e <strong>Rotas</strong> (calcular caminhos). Rotas sem internet ainda não existem. O mapa da Região Sul é grande (cerca de 500 MB): prefira Wi-Fi. Para guardar só uma área, use “Baixar área para offline” na navegação.</p>
      </header>
      {message && <p role="status" className="rounded-xl border border-edge bg-raised p-3 text-sm">{message}</p>}
      {!catalog ? <p className="text-muted">Lendo catálogo…</p> : (
        <>
          <p className="text-xs text-muted">Catálogo {catalog.catalogVersion} · atualizado {new Date(catalog.updatedAt).toLocaleString("pt-BR")}</p>
          <ul className="space-y-3">
            {catalog.packages.map((pkg) => {
              const record = installed.find((item) => item.id === pkg.id);
              const tiles = pkg.files.mapTiles;
              const searchReady = Boolean(pkg.files.searchIndex) && isOfflinePackageInstalled(pkg);
              const current = tiles ? record?.mapTilesSha256 === tiles.sha256 : searchReady;
              const resumable = tiles && !current ? partial[pkg.id] ?? 0 : 0;
              return (
                <li key={pkg.id} data-package-id={pkg.id} className="rounded-2xl border border-edge bg-panel p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-bold">{pkg.name}</h2>
                      <p className="mt-1 text-sm text-muted">{formatBytes(pkg.sizeBytes)} · versão {pkg.version}</p>
                      <p className="mt-2 text-sm">{pkg.changelog}</p>
                      <ul className="mt-2 flex flex-wrap gap-2 text-xs">
                        {CAPABILITIES.map(([key, label]) => {
                          const saved = key === "mapTiles" ? Boolean(record?.mapTilesSha256) : key === "searchIndex" && searchReady;
                          return (
                            <li key={key} data-capability={key} className="rounded-full bg-raised px-2 py-1 font-semibold text-muted">
                              {label}: {saved ? "no aparelho" : pkg.files[key] && pkg.status === "available" ? "disponível" : "não publicado"}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!current && pkg.status === "available" && (
                        <button type="button" className="btn-primary min-h-10" disabled={busy !== null} onClick={() => void install(pkg)}>
                          {busy === pkg.id ? "Baixando…" : resumable ? "Continuar download" : record && tiles ? "Atualizar mapa" : tiles ? "Baixar mapa offline" : "Baixar índice de busca"}
                        </button>
                      )}
                      {(record || searchReady || resumable > 0) && (
                        <button type="button" className="btn-quiet min-h-10" disabled={busy !== null} onClick={() => void remove(pkg)}>Remover</button>
                      )}
                      {!record && pkg.status !== "available" && <span className="rounded-full bg-raised px-3 py-1 text-xs font-semibold text-muted">Aguardando publicação no CDN</span>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted">Fonte: {catalog.attribution}. Google Maps e Waze permanecem links externos e não entram nos pacotes.</p>
        </>
      )}
    </section>
  );
}
