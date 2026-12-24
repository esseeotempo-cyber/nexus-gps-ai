"use client";
import { Layers, Radio, Satellite, Users } from "lucide-react";

type Source = { id: string; label: string; ok: boolean; detail?: string };

export default function FusionBadge({
  sources,
  compact = false,
}: {
  sources: Source[];
  compact?: boolean;
}) {
  // Shows clearly what was fused: OSRM + Valhalla + TomTom/Waze + community
  // Green = fused live, amber = stale, grey = offline
  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 rounded-full border border-white/10 bg-panel/80 px-2.5 py-1 text-xs font-semibold backdrop-blur ${compact ? "max-w-[260px]" : ""}`}
      aria-label="Fontes fundidas"
      title={sources.map((s) => `${s.label}: ${s.ok ? "ativo" : "indisponível"}${s.detail ? ` — ${s.detail}` : ""}`).join("\n")}
    >
      <Layers className="size-3.5 shrink-0 opacity-80" aria-hidden />
      {sources.map((s) => (
        <span
          key={s.id}
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${s.ok ? "bg-ok/15 text-ok border border-ok/30" : "bg-raised text-muted border border-edge"}`}
        >
          <span className={`size-2 rounded-full ${s.ok ? "bg-ok animate-pulse" : "bg-muted"}`} aria-hidden />
          {s.label}
        </span>
      ))}
    </div>
  );
}

export function buildFusionSources(opts: {
  providers: string[]; // OSRM, Valhalla
  trafficLive: boolean;
  trafficSources: string[];
  trafficFailed: string[];
  hasCommunity: boolean;
  gpsQuality: string;
}): Source[] {
  const out: Source[] = [];
  for (const p of opts.providers) out.push({ id: `route-${p}`, label: p, ok: true, detail: "rota" });
  if (opts.hasCommunity) out.push({ id: "community", label: "NEXUS", ok: true, detail: "alertas comunidade" });
  if (opts.trafficLive) {
    for (const t of opts.trafficSources) out.push({ id: `traffic-${t}`, label: t, ok: true, detail: "trânsito ao vivo" });
  } else {
    out.push({ id: "traffic-off", label: "trânsito", ok: false, detail: "sem fonte ao vivo conectada" });
  }
  for (const f of opts.trafficFailed) out.push({ id: `fail-${f}`, label: f, ok: false });
  out.push({ id: "gps", label: `GPS ${opts.gpsQuality}`, ok: opts.gpsQuality !== "sem sinal", detail: "fusão Kalman" });
  return out;
}
