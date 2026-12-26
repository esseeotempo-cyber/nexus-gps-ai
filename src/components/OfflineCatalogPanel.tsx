"use client";

import { useEffect, useState } from "react";
import { catalogSchema, type OfflineCatalog, type OfflinePackage } from "@/lib/catalog";
import { isOfflinePackageInstalled, markOfflinePackageInstalled, unmarkOfflinePackageInstalled } from "@/lib/client/offlineSearch";

const CACHE_NAME = "nexus-osm-packages-v1";
const absoluteUrl = (url: string) => new URL(url, window.location.origin).href;
const fileList = (pkg: OfflinePackage) => Object.values(pkg.files).filter((file) => file !== null);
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

async function saveMetadata(pkg: OfflinePackage) {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("nexus-offline", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("packages", { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction("packages", "readwrite");
      transaction.objectStore("packages").put({ id: pkg.id, version: pkg.version, sha256: pkg.sha256, mapTilesSha256: pkg.files.mapTiles?.sha256 ?? null, installedAt: Date.now() });
      transaction.oncomplete = () => { request.result.close(); resolve(); };
      transaction.onerror = () => { request.result.close(); reject(transaction.error); };
    };
  });
}

async function removeMetadata(pkg: OfflinePackage) {
  await new Promise<void>((resolve) => {
    const request = indexedDB.open("nexus-offline", 1);
    request.onerror = () => resolve();
    request.onsuccess = () => {
      const transaction = request.result.transaction("packages", "readwrite");
      transaction.objectStore("packages").delete(pkg.id);
      transaction.oncomplete = () => { request.result.close(); resolve(); };
      transaction.onerror = () => { request.result.close(); resolve(); };
    };
  });
  if (navigator.storage?.getDirectory) {
    try {
      const root = await navigator.storage.getDirectory();
      await Promise.all(fileList(pkg).map((file) => file && root.removeEntry(`nexus-${file.sha256}.${file.format === "pmtiles" ? "pmtiles" : "json"}`).catch(() => {})));
    } catch {
      // Cache Storage remains the supported fallback on browsers without OPFS.
    }
  }
}

async function saveToOpfs(file: OfflinePackage["files"][keyof OfflinePackage["files"]], blob: Blob) {
  if (!file || !navigator.storage?.getDirectory) return;
  const root = await navigator.storage.getDirectory();
  const extension = file.format === "pmtiles" ? "pmtiles" : "json";
  const handle = await root.getFileHandle(`nexus-${file.sha256}.${extension}`, { create: true });
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export default function OfflineCatalogPanel() {
  const [catalog, setCatalog] = useState<OfflineCatalog | null>(null);
  const [installed, setInstalled] = useState<string[]>([]);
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
          setInstalled(parsed.data.packages.filter(isOfflinePackageInstalled).map((pkg) => pkg.id));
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
    const files = fileList(pkg);
    const written: string[] = [];
    try {
      const estimate = await navigator.storage?.estimate();
      if (estimate?.quota && estimate.usage !== undefined && estimate.usage + (pkg.sizeBytes ?? 0) > estimate.quota) {
        throw new Error("Não há espaço suficiente neste aparelho. Libere armazenamento e tente novamente.");
      }
      const cache = await caches.open(CACHE_NAME);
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
        const contentType = file.format === "pmtiles" ? "application/vnd.pmtiles" : headers.get("Content-Type") ?? "application/json";
        const blob = new Blob([bytes], { type: contentType });
        await saveToOpfs(file, blob);
        await cache.put(url, new Response(bytes, { status: 200, headers }));
        written.push(url);
      }
      await saveMetadata(pkg);
      markOfflinePackageInstalled(pkg);
      setInstalled((items) => [...new Set([...items, pkg.id])]);
      setMessage(`${pkg.name} salvo neste aparelho. Dados salvos no armazenamento interno deste aparelho. Mapas vetoriais PMTiles podem ser exibidos sem conexão; cálculo de rotas offline depende de um grafo de roteamento instalado.`);
      window.dispatchEvent(new Event("nexus-offline-map-updated"));
    } catch (error) {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(written.map((url) => cache.delete(url)));
      setMessage(error instanceof Error ? error.message : "Não foi possível instalar o pacote offline.");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (pkg: OfflinePackage) => {
    setBusy(pkg.id);
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(fileList(pkg).map((file) => cache.delete(absoluteUrl(file.url))));
    await removeMetadata(pkg);
    unmarkOfflinePackageInstalled(pkg);
    setInstalled((items) => items.filter((id) => id !== pkg.id));
    setBusy(null);
    setMessage(`${pkg.name} removido deste aparelho.`);
    window.dispatchEvent(new Event("nexus-offline-map-updated"));
  };

  return (
    <section className="mx-auto w-full max-w-3xl space-y-5 px-5 py-8">
      <header>
        <p className="text-sm font-bold uppercase tracking-widest text-route">Painel NEXUS · dados abertos</p>
        <h1 className="mt-2 text-3xl font-extrabold">Pacotes offline da Região Sul</h1>
        <p className="mt-2 text-muted">Baixe o pacote vetorial PMTiles da Região Sul para guardar o mapa no armazenamento interno do aparelho. O arquivo é validado por tamanho e SHA-256 e permanece disponível sem conexão enquanto os dados do aplicativo não forem apagados.</p>
      </header>
      {message && <p role="status" className="rounded-xl border border-edge bg-raised p-3 text-sm">{message}</p>}
      {!catalog ? <p className="text-muted">Lendo catálogo…</p> : (
        <>
          <p className="text-xs text-muted">Catálogo {catalog.catalogVersion} · atualizado {new Date(catalog.updatedAt).toLocaleString("pt-BR")}</p>
          <ul className="space-y-3">
            {catalog.packages.map((pkg) => {
              const ready = installed.includes(pkg.id);
              return (
                <li key={pkg.id} className="rounded-2xl border border-edge bg-panel p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-bold">{pkg.name}</h2>
                      <p className="mt-1 text-sm text-muted">{formatBytes(pkg.sizeBytes)} · versão {pkg.version}</p>
                      <p className="mt-2 text-sm">{pkg.changelog}</p>
                    </div>
                    {ready ? (
                      <button type="button" className="btn-quiet min-h-10" disabled={busy !== null} onClick={() => void remove(pkg)}>Remover</button>
                    ) : pkg.status === "available" ? (
                      <button type="button" className="btn-primary min-h-10" disabled={busy !== null} onClick={() => void install(pkg)}>{busy === pkg.id ? "Baixando…" : pkg.files.mapTiles ? "Baixar mapa offline" : pkg.files.searchIndex ? "Baixar índice de busca" : "Baixar pacote"}</button>
                    ) : <span className="rounded-full bg-raised px-3 py-1 text-xs font-semibold text-muted">Aguardando publicação no CDN</span>}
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
