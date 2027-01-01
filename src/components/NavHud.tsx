"use client";

import { AlertTriangle, Camera, Pause, Play, Radio, X } from "lucide-react";
import type { NavState } from "@/lib/client/engine";
import type { Path } from "@/lib/geo";
import { fmtDistance, fmtDuration, fmtTime, INCIDENT_LABELS, splitDistance } from "@/lib/format";
import { roadName, shortInstruction } from "@/lib/guidance";
import type { RouteOption, SpeedCamera, TrafficStatus } from "@/lib/types";
import ManeuverIcon from "./ManeuverIcon";

export function ManeuverCard({ nav, compact }: { nav: NavState; compact?: boolean }) {
  if (nav.status === "waiting")
    return (
      <div className="hud-sign w-fit rounded-full px-4 py-2.5 text-sm font-bold text-white" role="status">
        Aguardando o sinal do GPS…
      </div>
    );
  if (nav.status === "arrived")
    return (
      <div className="hud-sign flex w-fit items-center gap-3 rounded-full px-5 py-3.5 text-white" role="status">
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
    <div className={`hud-sign overflow-hidden rounded-[3.5rem] text-white ${isCompact ? "max-w-[340px]" : ""}`}>
      <div className={`flex items-center gap-3.5 ${isCompact ? "px-4 py-3" : "px-5 pt-4 pb-3 max-sm:px-4"}`}>
        <span className={`grid size-14 shrink-0 place-items-center rounded-full bg-white text-emerald-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] ring-1 ring-white/35 ${nav.stage >= 1 ? "sign-nudge" : ""}`}>
          <ManeuverIcon kind={step.kind} dir={step.dir} exit={step.exit} className={`${isCompact ? "size-9" : "size-10"} shrink-0`} />
        </span>
        <div className="min-w-0">
          <p className={`num leading-none font-extrabold ${isCompact ? "text-[1.7rem]" : "text-[1.9rem] short:text-2xl max-sm:text-[1.6rem]"}`}>
            {d.value}
            <span className="ml-1 text-sm font-bold opacity-90">{d.unit}</span>
          </p>
          <p className={`mt-0.5 line-clamp-1 font-semibold leading-snug ${isCompact ? "text-[13px]" : "text-sm max-sm:text-[13px]"}`}>{step.kind === "arrive" ? "Seu destino" : step.kind === "stop" ? "Sua parada" : road || shortInstruction(step)}</p>
        </div>
      </div>
       {(lanes || chain) && (
        <div className={`mx-3.5 mb-3.5 flex items-center gap-1 rounded-full bg-black/25 ${isCompact ? "min-h-9 px-4 py-1.5 text-xs" : "min-h-10 px-4 py-1.5"}`}>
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
        : "bg-[#0b1e3a]/78 text-white";
  return (
    <p role="status" className={`flex w-fit max-w-full items-center gap-2 rounded-full border border-white/25 px-3.5 py-2 text-xs leading-tight font-bold shadow-[0_10px_26px_rgba(2,12,32,0.35)] backdrop-blur-xl ${tone !== "info" ? "alert-pulse" : ""} ${styles}`}>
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
    <div className="flex items-center gap-2">
      <div
        className="grid size-24 place-items-center rounded-full p-[6px] shadow-[0_16px_38px_rgba(2,12,32,0.45)] short:size-[4.5rem]"
        style={{
          background: `conic-gradient(from 210deg, ${over ? "#ef4444" : "#22d3ee"} ${Math.min(100, (nav.speedKmh / Math.max(60, limit ?? 120)) * 100) * 0.83}%, rgba(255,255,255,0.22) 0)`,
        }}
        aria-label={`Velocidade ${nav.speedKmh} quilômetros por hora`}
      >
        <div className={`grid size-full place-content-center rounded-full text-center text-white ${over ? "bg-gradient-to-br from-red-500 to-red-700" : "bg-[#081a33]/92 backdrop-blur-xl"}`}>
          <span className="num text-3xl leading-none font-extrabold tracking-tight short:text-2xl">{nav.speedKmh}</span>
          <span className="mt-0.5 text-[11px] font-bold tracking-[0.18em] text-cyan-200/90 uppercase short:text-[10px]">km/h</span>
        </div>
      </div>
      {limit !== null && (
        <div
          className="num grid size-14 place-items-center rounded-full border-[6px] border-red-600 bg-white pt-0.5 text-xl font-extrabold text-black shadow-[0_12px_28px_rgba(2,12,32,0.4)] ring-2 ring-white/60 short:size-12 short:text-lg"
          aria-label={`Limite ${limit} quilômetros por hora`}
        >
          {limit}
        </div>
      )}
    </div>
  );
}

/** Próximo radar da rota, sempre visível durante a navegação. */
export function RadarNotice({ nav, cameras }: { nav: NavState; cameras: SpeedCamera[] | null }) {
  if (nav.status !== "active") return null;
  if (cameras === null)
    return (
      <p role="status" className="hud-glass flex w-fit items-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold text-white">
        <Camera className="size-4 text-cyan-300" aria-hidden /> Radares: consultando a rota…
      </p>
    );
  const next = cameras.find((c) => c.at >= nav.at - 30);
  if (!next)
    return (
      <p role="status" className="hud-glass flex w-fit items-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold text-white">
        <Camera className="size-4 text-emerald-300" aria-hidden />
        {cameras.length ? `Sem radar à frente · ${cameras.length} na rota` : "Sem radar mapeado nesta rota"}
      </p>
    );
  const distance = Math.max(0, next.at - nav.at);
  const near = distance <= 600;
  return (
    <p
      role="status"
      className={`flex w-fit items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-extrabold shadow-[0_12px_30px_rgba(2,12,32,0.4)] backdrop-blur-xl ${
        near ? "alert-pulse border-amber-200/70 bg-gradient-to-r from-amber-400 to-orange-500 text-[#2b1600]" : "hud-glass text-white"
      }`}
    >
      <Camera className={`size-4 ${near ? "" : "text-cyan-300"}`} aria-hidden />
      Radar em {fmtDistance(distance)}
      {next.maxspeed ? <span className="rounded-full bg-white px-1.5 py-0.5 text-[11px] font-black text-red-700 ring-2 ring-red-600">{next.maxspeed}</span> : null}
      <span className="font-semibold opacity-80">· {cameras.length} na rota</span>
    </p>
  );
}

export function TripBar({
  nav,
  route,
  destination,
  source,
  traffic,
  onEnd,
}: {
  nav: NavState;
  route: RouteOption;
  destination: string;
  /** De onde vem a posição: GPS fundido ou simulação. */
  source: string;
  /** Estado das fontes de trânsito, quando conhecido. */
  traffic: TrafficStatus | null;
  onEnd: () => void;
}) {
  const total = route.distance || 1;
  const pct = Math.min(100, Math.max(0, (1 - nav.remainingM / total) * 100));
  const live = traffic?.live ?? null;
  const trafficLabel =
    traffic === null
      ? "trânsito não consultado"
      : live
        ? `trânsito ao vivo${traffic.sources.length ? ` · ${traffic.sources.join(", ")}` : ""}`
        : traffic.configured === false
          ? "trânsito não configurado"
          : "trânsito indisponível";
  return (
    <div className="hud-glass rounded-[3.5rem] px-7 pt-4 pb-4.5 text-white short:pt-3 short:pb-3.5">
      <div className="flex items-center gap-4">
        <dl className="num flex min-w-0 flex-1 items-baseline gap-x-6 max-sm:gap-x-4 [&>div+div]:border-l [&>div+div]:border-white/15 [&>div+div]:pl-6 max-sm:[&>div+div]:pl-4">
          <div>
            <dt className="text-[11px] font-bold tracking-[0.14em] text-cyan-200/80 uppercase">Chegada</dt>
            <dd className="text-2xl leading-tight font-bold max-sm:text-xl short:text-xl">{fmtTime(new Date(nav.eta))}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-bold tracking-[0.14em] text-cyan-200/80 uppercase">Tempo</dt>
            <dd className="text-2xl leading-tight font-bold whitespace-nowrap text-[#6ff0b4] max-sm:text-xl short:text-xl">{fmtDuration(nav.remainingS)}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-bold tracking-[0.14em] text-cyan-200/80 uppercase">Distância</dt>
            <dd className="text-2xl leading-tight font-bold whitespace-nowrap max-sm:text-xl short:text-xl">{fmtDistance(nav.remainingM)}</dd>
          </div>
        </dl>
        <button type="button" onClick={onEnd} aria-label="Encerrar navegação" className="grid size-12 shrink-0 place-items-center rounded-full border border-white/30 bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-[0_12px_28px_rgba(220,38,38,0.45)] transition-transform hover:scale-105">
          <X className="size-6" aria-hidden />
        </button>
      </div>
      <p className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] font-semibold text-slate-200 short:mt-1.5">
        <Dot color={nav.mode === "simulation" ? "bg-amber" : nav.status !== "active" ? "bg-muted" : nav.accuracy <= 25 ? "bg-ok" : "bg-amber"} />
        {source}
        <span aria-hidden>·</span>
        <Dot color={live === null ? "bg-muted" : live ? "bg-ok" : "bg-muted"} />
        <span className="inline-flex items-center gap-1"><Radio className={`size-3.5 ${live ? "text-emerald-300" : "text-slate-400"}`} aria-hidden />{trafficLabel}</span>
        <span aria-hidden>·</span>
        Rota {route.provider}
      </p>
      <div className="relative mt-3 h-2.5 rounded-full bg-white/15 short:mt-2" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`Percurso até ${destination}`}>
        <div className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-sky-400 to-emerald-300 shadow-[0_0_14px_rgba(56,189,248,0.75)]" style={{ width: `${pct}%` }} />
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
    <div className="hud-glass flex items-center gap-0.5 rounded-full p-1 text-white" aria-label="Controles da simulação">
      <button type="button" onClick={onPause} aria-label={nav.paused ? "Continuar" : "Pausar"} className="grid size-9 place-items-center rounded-full hover:bg-white/15">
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
          className={`num h-10 min-w-10 rounded-full px-2 text-sm font-bold hover:bg-white/15 aria-pressed:bg-cyan-300 aria-pressed:text-[#06223d] ${compact ? "max-sm:hidden" : "max-sm:tight:hidden"}`}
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
    <svg viewBox="0 0 120 120" className="hud-glass size-28 rounded-full short:size-24" role="img" aria-label="Traçado à frente">
      <defs>
        <clipPath id="radar">
          <circle cx="60" cy="60" r="57" />
        </clipPath>
      </defs>
      <circle cx="60" cy="60" r="58" fill="rgba(8,47,73,0.55)" stroke="rgba(125,211,252,0.65)" strokeWidth="2.5" />
      <g clipPath="url(#radar)">
        <polyline points={pts} fill="none" stroke="#082f49" strokeWidth="10" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={pts} fill="none" stroke="#22d3ee" strokeWidth="5.5" strokeLinejoin="round" strokeLinecap="round" />
      </g>
      <path d="M60 70 69 91 60 87 51 91Z" fill="#fff" stroke="#1b2145" strokeWidth="1.5" />
      <text x={60 + Math.cos(n) * 48} y={60 + Math.sin(n) * 48 + 4} textAnchor="middle" fontSize="12" fontWeight="800" fill="#ffc24a">
        N
      </text>
    </svg>
  );
}
