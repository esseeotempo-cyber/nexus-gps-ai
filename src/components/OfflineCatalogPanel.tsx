"use client";

import { useEffect, useState } from "react";
import { catalogSchema, type OfflineCatalog, type OfflinePackage } from "@/lib/catalog";
import { isOfflinePackageInstalled, markOfflinePackageInstalled, unmarkOfflinePackageInstalled } from "@/lib/client/offlineSearch";

const CACHE_NAME = "nexus-osm-packages-v1";
const fileList = (pkg: OfflinePackage) => Object.values(pkg.files).filter((file) => file !== null);
const formatBytes = (value: number | null) => {
  if (!value) return "Tamanho ainda não publicado";
  return value >= 1_000_000_000 ? `${(value / 1_000_000_000).toFixed(1)} GB` : `${Math.ceil(value / 1_000_000)} MB`;
};

async function hash(buffer: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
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
        setMessage(`Baixando ${pkg.name}: arquivo ${index + 1} de ${files.length}…`);
        const response = await fetch(file.url, { cache: "no-store" });
        if (!response.ok) throw new Error(`O CDN respondeu ${response.status} ao baixar um arquivo OSM.`);
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength !== file.sizeBytes) throw new Error("O tamanho do pacote não confere com o catálogo.");
        if ((await hash(bytes)).toLowerCase() !== file.sha256.toLowerCase()) throw new Error("O checksum SHA-256 não confere. Pacote descartado.");
        const headers = new Headers(response.headers);
        headers.set("X-Nexus-Package-SHA256", file.sha256);
        await cache.put(file.url, new Response(bytes, { status: 200, headers }));
        written.push(file.url);
      }
      markOfflinePackageInstalled(pkg);
      setInstalled((items) => [...new Set([...items, pkg.id])]);
      setMessage(`${pkg.name} salvo neste aparelho. Busca OSM offline pronta; rotas completas ainda precisam de serviço de roteamento.`);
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
    await Promise.all(fileList(pkg).map((file) => cache.delete(file.url)));
    unmarkOfflinePackageInstalled(pkg);
    setInstalled((items) => items.filter((id) => id !== pkg.id));
    setBusy(null);
    setMessage(`${pkg.name} removido deste aparelho.`);
  };

  return (
    <section className="mx-auto w-full max-w-3xl space-y-5 px-5 py-8">
      <header>
        <p className="text-sm font-bold uppercase tracking-widest text-route">Painel NEXUS · dados abertos</p>
        <h1 className="mt-2 text-3xl font-extrabold">Pacotes offline da Região Sul</h1>
        <p className="mt-2 text-muted">Pacotes são servidos por CDN configurada no catálogo. O Railway hospeda apenas o app e o catálogo leve.</p>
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
                      <button type="button" className="btn-primary min-h-10" disabled={busy !== null} onClick={() => void install(pkg)}>{busy === pkg.id ? "Baixando…" : "Baixar pacote"}</button>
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
