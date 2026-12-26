"use client";
import { Satellite, Triangle } from "lucide-react";
import type { NavState } from "@/lib/client/engine";

export default function GpsStatus({ nav, compact, onRetry }: { nav: NavState; compact?: boolean; onRetry?: () => void }) {
  if (nav.mode === "simulation") {
    return <div className={`rounded-full border border-white/10 bg-night/85 px-3 py-1.5 text-xs font-semibold text-sky-200 backdrop-blur ${compact ? "scale-95" : ""}`}>Simulação</div>;
  }
  const q = nav.gpsQuality ?? "sem sinal";
  const waitingForFix = nav.mode === "gps" && nav.status === "waiting" && q === "sem sinal";
  const acc = nav.accuracy;
  const color =
    waitingForFix ? "text-muted" : q === "excelente" ? "text-ok" : q === "boa" ? "text-sky-300" : q === "fraca" ? "text-amber" : "text-danger";
  const bars = q === "excelente" ? 4 : q === "boa" ? 3 : q === "fraca" ? 2 : q === "sem sinal" ? 0 : 1;
  return (
    <div
      className={`flex items-center gap-2 rounded-full bg-night/85 px-3 py-1.5 text-xs font-semibold backdrop-blur border border-white/10 ${compact ? "scale-95" : ""}`}
      title={nav.gpsError ?? (waitingForFix ? "Aguardando a primeira posição do GPS." : `GPS ${q}${q === "sem sinal" ? "" : ` • ±${acc}m`} • ${nav.gpsStale ? "sem atualização" : "ao vivo"}${nav.weakSignal ? " — sinal fraco" : ""}`)}
    >
      <Satellite className={`size-4 ${color}`} aria-hidden />
      <span className="hidden sm:inline">GPS</span>
      <span className={color}>{waitingForFix ? "aguardando sinal" : q}</span>
      {!waitingForFix && q !== "sem sinal" && <span className="text-muted">±{acc}m</span>}
      <div className="flex gap-0.5 ml-1" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-2.5 w-1 rounded-sm ${i <= bars ? color.replace("text-", "bg-") : "bg-white/15"}`} />
        ))}
      </div>
      {nav.gpsStale && <span className="ml-1 inline-flex items-center gap-1 text-amber"><Triangle className="size-3" /> stale</span>}
      {nav.gpsError && onRetry && <button type="button" className="ml-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white" onClick={onRetry}>Tentar de novo</button>}
    </div>
  );
}
