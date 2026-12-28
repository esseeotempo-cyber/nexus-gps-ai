"use client";

import { AlertTriangle, Pause, Play, X } from "lucide-react";
import type { NavState } from "@/lib/client/engine";
import type { Path } from "@/lib/geo";
import { fmtDistance, fmtDuration, fmtTime, INCIDENT_LABELS, splitDistance } from "@/lib/format";
import { roadName, shortInstruction } from "@/lib/guidance";
import type { RouteOption } from "@/lib/types";
import ManeuverIcon from "./ManeuverIcon";

export function ManeuverCard({ nav, compact }: { nav: NavState; compact?: boolean }) {
  if (nav.status === "waiting")
    return (
      <div className="rounded-lg bg-sign/90 px-3.5 py-2.5 text-sm font-semibold backdrop-blur" role="status">
        Aguardando o sinal do GPS…
      </div>
    );
  if (nav.status === "arrived")
    return (
      <div className="flex items-center gap-3 rounded-xl bg-sign px-4 py-3" role="status">
        <ManeuverIcon kind="arrive" dir="straight" className="size-8 shrink-0" />
        <p className="text-base font-bold">Você chegou</p>
      </div>
    );
  if (!nav.next) return null;
  const { step, then, distance } = nav.next;
  const d = splitDistance(distance);
  const road = roadName(step);
  const chain = then && then.at - step.at < 250 ? then : null;
  const lanes = nav.stage >= 1 && step.lanes && step.lanes.length > 1 ? step.lanes : null;
  // Compact driving mode: smaller, less dominant, doesn't grow UI
  const isCompact = compact || nav.mode !== "simulation";
  return (
    <div className={`overflow-hidden rounded-xl bg-sign shadow-[0_4px_14px_rgba(12,16,42,0.35)] border border-white/5 ${isCompact ? "max-w-[340px]" : ""}`}>
      <div className={`flex items-center gap-3 ${isCompact ? "px-3 py-2.5" : "px-4 pt-3 pb-2.5 max-sm:px-3"}`}>
        <ManeuverIcon kind={step.kind} dir={step.dir} exit={step.exit} className={`${isCompact ? "size-9" : "size-10"} shrink-0`} />
        <div className="min-w-0">
          <p className={`num leading-none font-extrabold ${isCompact ? "text-[1.7rem]" : "text-[1.9rem] short:text-2xl max-sm:text-[1.6rem]"}`}>
            {d.value}
            <span className="ml-1 text-sm font-bold opacity-90">{d.unit}</span>
          </p>
          <p className={`mt-0.5 line-clamp-1 font-semibold leading-snug ${isCompact ? "text-[13px]" : "text-sm max-sm:text-[13px]"}`}>{step.kind === "arrive" ? "Seu destino" : step.kind === "stop" ? "Sua parada" : road || shortInstruction(step)}</p>
        </div>
      </div>
       {(lanes || chain) && (
        <div className={`flex items-center gap-1 bg-sign-deep ${isCompact ? "min-h-8 px-3 py-1 text-xs" : "min-h-9 px-3 py-1"}`}>
          {lanes ? (
            <ul className="flex items-center" aria-label="Faixas">
              {lanes.map((l, i) => (
                <li
                  key={i}
                  aria-label={l.valid ? "faixa indicada" : "outra faixa"}
                  className={`flex border-white/25 px-1.5 not-first:border-l not-first:border-dashed ${l.valid ? (nav.stage >= 2 ? "lane-pulse" : "") : "opacity-30"}`}
                >
                  <ManeuverIcon dir={l.dirs.find((x) => x === step.dir) ?? l.dirs[0] ?? "straight"} className="size-8" />
                </li>
              ))}
            </ul>
          ) : (
            chain && (
              <p className="flex items-center gap-1.5 text-xs font-semibold opacity-95">
                Depois
                <ManeuverIcon kind={chain.kind} dir={chain.dir} exit={chain.exit} className="size-5" />
                <span className="line-clamp-1">{roadName(chain) || shortInstruction(chain)}</span>
              </p>
            )
          )}
        </div>
      )}
    </div>
  );
}

/** Avisos com prioridade única, para não empilhar mensagens sobre a pista. */
export function RoadNotice({ nav, route }: { nav: NavState; route: RouteOption }) {
  const incident = route.incidents.find((i) => (i.at ?? 0) > nav.at && (i.at ?? 0) - nav.at < 1500);
  let text: string | null = null;
  let tone: "warn" | "info" | "critical" = "info";
  if (nav.offRoute) {
    text = "Fora da rota. Recalculando…";
    tone = "warn";
  } else if (nav.mode === "gps" && nav.status === "active" && nav.gpsQuality === "sem sinal") {
    text = "GPS sem sinal. Aguardando uma posição atualizada.";
    tone = "warn";
  } else if (nav.mode === "gps" && nav.weakSignal && nav.status === "active") {
    text = `GPS fraco ±${nav.accuracy}m — confira a posição e mantenha atenção à via`;
    tone = "warn";
  } else if (incident) {
    text = `${INCIDENT_LABELS[incident.type]} em ${fmtDistance((incident.at ?? 0) - nav.at)}`;
    tone = "critical";
  } else if (nav.curve) {
    text = `Curva à ${nav.curve.side === "right" ? "dir" : "esq"} em ${fmtDistance(nav.curve.in)}: ${nav.curve.advisory} km/h`;
    tone = "warn";
  } else if (nav.span?.tunnel) {
    text = "Túnel à frente";
   tone = "info";
  } else if (nav.span?.unpaved) text = "Trecho sem asfalto";
  if (!text || nav.status !== "active") return null;
  const styles =
    tone === "critical"
      ? "bg-danger text-white"
      : tone === "warn"
        ? "bg-amber text-night"
        : "bg-panel/90 text-ink border border-white/10";
  return (
    <p role="status" className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-xs leading-none font-semibold backdrop-blur ${styles}`}>
      <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

function Dot({ color }: { color: string }) {
  return <span aria-hidden className={`inline-block size-2 rounded-full ${color}`} />;
}

export function Speed({ nav }: { nav: NavState }) {
  const limit = nav.span?.limit ?? null;
  const over = limit !== null && nav.speedKmh > limit * 1.08;
  return (
    <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-panel/90 p-2 shadow-lg backdrop-blur-md">
      <div
        className={`grid size-[4.75rem] place-content-center rounded-2xl text-center shadow-inner short:size-16 ${over ? "bg-danger text-night" : "bg-panel"}`}
        aria-label={`Velocidade ${nav.speedKmh} quilômetros por hora`}
      >
        <span className="num text-3xl leading-none font-extrabold short:text-2xl">{nav.speedKmh}</span>
        <span className="mt-0.5 text-xs font-semibold tracking-wide short:text-[10px]">KM/H</span>
      </div>
      {limit !== null && (
        <div
          className="num grid size-12 place-items-center rounded-xl border-[4px] border-[#d92332] bg-white pt-0.5 text-lg font-extrabold text-black short:size-11 short:text-base"
          aria-label={`Limite ${limit} quilômetros por hora`}
        >
          {limit}
        </div>
      )}
    </div>
  );
}

export function TripBar({
  nav,
  route,
  destination,
  source,
  live,
  onEnd,
}: {
  nav: NavState;
  route: RouteOption;
  destination: string;
  /** De onde vem a posição: GPS fundido ou simulação. */
  source: string;
  /** Se há fonte de trânsito ao vivo ativa, quando conhecida. */
  live: boolean | null;
  onEnd: () => void;
}) {
  const total = route.distance || 1;
  const pct = Math.min(100, (nav.at / total) * 100);
  return (
    <div className="rounded-2xl bg-panel px-4 pt-3 pb-3.5 shadow-[0_6px_18px_rgba(12,16,42,0.45)] short:pt-2 short:pb-2.5">
      <div className="flex items-center gap-4">
        <dl className="num flex min-w-0 flex-1 items-baseline gap-x-5 max-sm:gap-x-3.5">
          <div>
            <dt className="text-sm text-muted">Chegada</dt>
            <dd className="text-2xl leading-tight font-bold max-sm:text-xl short:text-xl">{fmtTime(new Date(nav.eta))}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Tempo</dt>
            <dd className="text-2xl leading-tight font-bold whitespace-nowrap text-[#6ff0b4] max-sm:text-xl short:text-xl">{fmtDuration(nav.remainingS)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Distância</dt>
            <dd className="text-2xl leading-tight font-bold whitespace-nowrap max-sm:text-xl short:text-xl">{fmtDistance(nav.remainingM)}</dd>
          </div>
        </dl>
        <button type="button" onClick={onEnd} aria-label="Encerrar navegação" className="grid size-12 shrink-0 place-items-center rounded-full bg-[#5a2745] text-[#ffd3d6] hover:bg-[#73304f]">
          <X className="size-6" aria-hidden />
        </button>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted short:mt-1.5">
        <Dot color={nav.mode === "simulation" ? "bg-amber" : nav.status !== "active" ? "bg-muted" : nav.accuracy <= 25 ? "bg-ok" : "bg-amber"} />
        {source}
        <span aria-hidden>·</span>
        <Dot color={live === null ? "bg-muted" : live ? "bg-ok" : "bg-muted"} />
        {live === null ? "trânsito não consultado" : live ? "trânsito ao vivo" : "sem trânsito ao vivo"}
        <span aria-hidden>·</span>
        Rota {route.provider}
      </p>
      <div className="relative mt-2 h-2 rounded-full bg-raised short:mt-1.5" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`Percurso até ${destination}`}>
        <div className="h-full rounded-full bg-route" style={{ width: `${pct}%` }} />
        {route.incidents.map((i) => (
          <span key={i.id} title={INCIDENT_LABELS[i.type]} className="absolute top-1/2 size-3.5 -translate-1/2 rounded-full border-2 border-panel bg-danger" style={{ left: `${((i.at ?? 0) / total) * 100}%` }} />
        ))}
      </div>
    </div>
  );
}

const RATES = [1, 2, 4, 8];

export function SimulationBar({ nav, compact, onPause, onRate }: { nav: NavState; compact?: boolean; onPause: () => void; onRate: (r: number) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-full bg-panel p-1 pl-4 shadow-[0_3px_10px_rgba(12,16,42,0.45)]">
      <span className="mr-1 text-sm font-semibold text-amber">Simulação</span>
      <button type="button" onClick={onPause} aria-label={nav.paused ? "Continuar" : "Pausar"} className="grid size-10 place-items-center rounded-full hover:bg-raised">
        {nav.paused ? <Play className="size-5" aria-hidden /> : <Pause className="size-5" aria-hidden />}
      </button>
      <button
        type="button"
        aria-label={`Velocidade da simulação: ${nav.rate} vezes. Trocar`}
        onClick={() => onRate(RATES[(RATES.indexOf(nav.rate) + 1) % RATES.length])}
        className={`num hidden h-10 min-w-10 rounded-full bg-route px-2 text-sm font-bold text-night ${compact ? "max-sm:block" : "max-sm:tight:block"}`}
      >
        {nav.rate}×
      </button>
      {RATES.map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={nav.rate === r}
          onClick={() => onRate(r)}
          className={`num h-10 min-w-10 rounded-full px-2 text-sm font-bold hover:bg-raised aria-pressed:bg-route aria-pressed:text-night ${compact ? "max-sm:hidden" : "max-sm:tight:hidden"}`}
        >
          {r}×
        </button>
      ))}
    </div>
  );
}

/** Radar da rota: os próximos ~700 m, sempre com o rumo para cima. */
export function RouteRadar({ path, at, heading }: { path: Path; at: number; heading: number }) {
  const [cx, cy] = path.at(at);
  const kx = 111320 * Math.cos((cy * Math.PI) / 180);
  const scale = 52 / 620;
  const a = (-heading * Math.PI) / 180;
  const pts = path
    .slice(at - 120, at + 1100)
    .map(([lng, lat]) => {
      const x = (lng - cx) * kx * scale;
      const y = -(lat - cy) * 110574 * scale;
      return `${(60 + x * Math.cos(a) - y * Math.sin(a)).toFixed(1)},${(82 + x * Math.sin(a) + y * Math.cos(a)).toFixed(1)}`;
    })
    .join(" ");
  const n = ((-heading - 90) * Math.PI) / 180;
  return (
    <svg viewBox="0 0 120 120" className="size-32 rounded-full bg-panel shadow-[0_3px_10px_rgba(12,16,42,0.45)]" role="img" aria-label="Traçado à frente">
      <defs>
        <clipPath id="radar">
          <circle cx="60" cy="60" r="57" />
        </clipPath>
      </defs>
      <circle cx="60" cy="60" r="58" fill="none" stroke="#434c85" strokeWidth="3" />
      <g clipPath="url(#radar)">
        <polyline points={pts} fill="none" stroke="#0d3f63" strokeWidth="9" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={pts} fill="none" stroke="#2fdcf2" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" />
      </g>
      <path d="M60 70 69 91 60 87 51 91Z" fill="#fff" stroke="#1b2145" strokeWidth="1.5" />
      <text x={60 + Math.cos(n) * 48} y={60 + Math.sin(n) * 48 + 4} textAnchor="middle" fontSize="12" fontWeight="800" fill="#ffc24a">
        N
      </text>
    </svg>
  );
}
