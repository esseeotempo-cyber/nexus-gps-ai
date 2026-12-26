"use client";

import { useEffect, useState } from "react";
import { catalogSchema, type OfflineCatalog } from "@/lib/catalog";

type Validation = { packageId: string; kind: string; status: "ok" | "error"; message: string };

export default function NexusAdminPanel() {
  const [catalog, setCatalog] = useState<OfflineCatalog | null>(null);
  const [json, setJson] = useState("");
  const [token, setToken] = useState("");
  const [results, setResults] = useState<Validation[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Carregando catálogo…");

  useEffect(() => {
    let active = true;
    fetch("/api/nexus/manifest.json", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Catálogo respondeu ${response.status}.`);
        const parsed = catalogSchema.parse(await response.json());
        if (!active) return;
        setCatalog(parsed);
        setJson(JSON.stringify(parsed, null, 2));
        setMessage("Catálogo pronto. Assets baixáveis só ficam disponíveis depois da validação de URL, CORS, Range, tamanho e checksum.");
      })
      .catch((error: unknown) => {
        if (active) setMessage(error instanceof Error ? error.message : "Não foi possível carregar o catálogo.");
      });
    return () => { active = false; };
  }, []);

  const submit = async (action: "validate" | "publish") => {
    setBusy(true);
    setResults([]);
    try {
      const parsed = catalogSchema.parse(JSON.parse(json));
      const endpoint = action === "validate" ? "/api/nexus/validate" : "/api/nexus/manifest.json";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(parsed),
      });
      const result = await response.json();
      if (Array.isArray(result.results)) setResults(result.results);
      if (!response.ok) throw new Error(result.error ?? `Servidor respondeu ${response.status}.`);
      if (action === "publish") {
        setMessage(`Versão ${result.catalogVersion} publicada no PostgreSQL. O catálogo do PWA já pode consultá-la.`);
        const refreshed = await fetch("/api/nexus/manifest.json", { cache: "no-store" });
        const latest = catalogSchema.parse(await refreshed.json());
        setCatalog(latest);
        setJson(JSON.stringify(latest, null, 2));
      } else setMessage(result.valid ? "Todas as URLs passaram nas verificações." : "Há URLs que precisam de correção antes da publicação.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível concluir a operação.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 px-5 py-8">
      <header>
        <p className="text-sm font-bold uppercase tracking-widest text-route">Painel NEXUS · OSM</p>
        <h1 className="mt-2 text-3xl font-extrabold">Publicação de mapas offline</h1>
        <p className="mt-2 text-muted">O painel publica apenas o manifesto. Os tiles, índices e grafos ficam em storage/CDN externo e não entram no repositório nem no build Railway.</p>
      </header>
      <p role="status" className="rounded-xl border border-edge bg-raised p-3 text-sm">{message}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {catalog?.packages.map((pkg) => <article key={pkg.id} className="rounded-xl border border-edge bg-panel p-4">
          <h2 className="font-bold">{pkg.name}</h2>
          <p className="mt-1 text-sm text-muted">{pkg.id} · {pkg.version}</p>
          <p className="mt-2 text-xs">{pkg.status === "available" ? `${pkg.sizeBytes?.toLocaleString("pt-BR")} bytes · SHA-256 ${pkg.sha256}` : "Assets ainda não publicados"}</p>
        </article>)}
      </div>
      <label className="block text-sm font-semibold">Token administrativo
        <input type="password" autoComplete="current-password" value={token} onChange={(event) => setToken(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-edge bg-night px-3" />
      </label>
      <label className="block text-sm font-semibold">Manifesto JSON
        <textarea value={json} onChange={(event) => setJson(event.target.value)} spellCheck={false} className="mt-2 min-h-96 w-full rounded-lg border border-edge bg-night p-3 font-mono text-xs" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-quiet min-h-11" disabled={busy || !token} onClick={() => void submit("validate")}>Validar URLs, CORS e Range</button>
        <button type="button" className="btn-primary min-h-11" disabled={busy || !token} onClick={() => void submit("publish")}>Publicar versão</button>
      </div>
      {!!results.length && <ul className="space-y-2" aria-label="Resultado da validação">{results.map((item) => <li key={`${item.packageId}:${item.kind}`} className={`rounded-lg border p-3 text-sm ${item.status === "ok" ? "border-emerald-500/30 bg-emerald-950/30" : "border-rose-500/30 bg-rose-950/30"}`}><strong>{item.packageId} · {item.kind}</strong>: {item.message}</li>)}</ul>}
      <p className="text-xs text-muted">Dados OSM © OpenStreetMap contributors, ODbL 1.0. Google Maps e Waze são apenas links externos para abrir com internet.</p>
    </section>
  );
}
