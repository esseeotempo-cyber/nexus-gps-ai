import { decodePolyline, detectCurves, distance, encodePolyline, Path } from "@/lib/geo";
import { fmtDistance, fmtDuration } from "@/lib/format";
import { needsPrompt } from "@/lib/guidance";
import type { Profile } from "@/lib/settings";
import type { Direction, Lane, LngLat, ManeuverKind, RoadSpan, RouteOption, RoutesResponse, Step } from "@/lib/types";
import { fetchJson, HttpError } from "./http";
import { boxesAlong, incidentsIn, onRoute } from "./traffic";

const OSRM = process.env.OSRM_URL || "https://router.project-osrm.org";
const VALHALLA = process.env.VALHALLA_URL || "https://valhalla1.openstreetmap.de";

export type RouteRequest = {
  points: LngLat[];
  avoidTolls: boolean;
  avoidHighways: boolean;
  avoidUnpaved?: boolean;
  profile: Profile;
};

type Draft = Pick<RouteOption, "id" | "provider" | "coords" | "duration" | "steps"> & { distance?: number };

/* ---------------------------------- OSRM --------------------------------- */

type OsrmStep = {
  distance: number;
  name: string;
  ref?: string;
  geometry: { coordinates: LngLat[] };
  maneuver: { type: string; modifier?: string; exit?: number };
  intersections: { lanes?: { valid: boolean; indications: string[] }[] }[];
};
type OsrmResponse = { code: string; routes?: { duration: number; distance?: number; legs: { steps: OsrmStep[] }[] }[] };

const OSRM_KIND: Record<string, ManeuverKind> = {
  depart: "depart",
  arrive: "arrive",
  turn: "turn",
  "end of road": "turn",
  "roundabout turn": "turn",
  "on ramp": "ramp",
  "off ramp": "ramp",
  fork: "fork",
  merge: "merge",
  roundabout: "roundabout",
  rotary: "roundabout",
  "exit roundabout": "roundabout-exit",
  "exit rotary": "roundabout-exit",
};

const toDir = (text?: string): Direction => {
  const d = (text ?? "straight").replace(" ", "-");
  return (["slight-left", "left", "sharp-left", "slight-right", "right", "sharp-right", "uturn"].includes(d)
    ? d
    : "straight") as Direction;
};

async function osrm(req: RouteRequest): Promise<Draft[]> {
  const pts = req.points.map((p) => p.map((v) => v.toFixed(6)).join(",")).join(";");
  const alt = req.points.length === 2 ? "3" : "false";
  const data = await fetchJson<OsrmResponse>(
    `${OSRM}/route/v1/driving/${pts}?alternatives=${alt}&steps=true&overview=false&geometries=geojson`,
    { ttl: 300, timeout: 15000 },
  );
  return (data.routes ?? []).map((r, index) => {
    const coords: LngLat[] = [];
    const marks: { step: OsrmStep; at: number; lastLeg: boolean }[] = [];
    r.legs.forEach((leg, l) => {
      for (const step of leg.steps) {
        const g = step.geometry.coordinates;
        const joined = coords.length > 0;
        marks.push({ step, at: joined ? coords.length - 1 : 0, lastLeg: l === r.legs.length - 1 });
        for (const c of joined ? g.slice(1) : g) coords.push(c);
      }
    });
    const cum = new Path(coords).cum;
    const steps: Step[] = [];
    for (const { step, at, lastLeg } of marks) {
      const type = step.maneuver.type;
      if (type === "depart" && steps.length) continue;
      let kind = OSRM_KIND[type] ?? "continue";
      let dir = toDir(step.maneuver.modifier);
      if (type === "arrive") {
        kind = lastLeg ? "arrive" : "stop";
        dir = "straight";
      }
      if (type === "new name") dir = "straight";
      if (kind === "continue" && dir !== "straight") kind = "turn";
      if (dir === "uturn" && kind === "turn") kind = "uturn";
      const lanes = step.intersections[0]?.lanes?.map(
        (l): Lane => ({ valid: l.valid, dirs: l.indications.filter((i) => i !== "none").map(toDir) }),
      );
      steps.push({ kind, dir, name: step.name, ref: step.ref ?? "", at: cum[at], exit: step.maneuver.exit, lanes });
    }
    return { id: `osrm-${index}`, provider: "OSRM", coords, duration: r.duration, distance: r.distance, steps };
  });
}

/* -------------------------------- Valhalla -------------------------------- */

type ValhallaManeuver = {
  type: number;
  street_names?: string[];
  begin_street_names?: string[];
  begin_shape_index: number;
  roundabout_exit_count?: number;
  lanes?: { directions: number; valid?: number; active?: number }[];
};
type ValhallaTrip = { legs: { shape: string; maneuvers: ValhallaManeuver[] }[]; summary: { time: number; length?: number } };
type ValhallaResponse = { trip?: ValhallaTrip; alternates?: { trip: ValhallaTrip }[] };

const V: Record<number, [ManeuverKind, Direction]> = {
  1: ["depart", "straight"],
  2: ["depart", "right"],
  3: ["depart", "left"],
  4: ["arrive", "straight"],
  5: ["arrive", "right"],
  6: ["arrive", "left"],
  9: ["turn", "slight-right"],
  10: ["turn", "right"],
  11: ["turn", "sharp-right"],
  12: ["uturn", "uturn"],
  13: ["uturn", "uturn"],
  14: ["turn", "sharp-left"],
  15: ["turn", "left"],
  16: ["turn", "slight-left"],
  17: ["ramp", "straight"],
  18: ["ramp", "right"],
  19: ["ramp", "left"],
  20: ["ramp", "right"],
  21: ["ramp", "left"],
  22: ["fork", "straight"],
  23: ["fork", "slight-right"],
  24: ["fork", "slight-left"],
  25: ["merge", "straight"],
  26: ["roundabout", "straight"],
  27: ["roundabout-exit", "straight"],
  28: ["ferry", "straight"],
  37: ["merge", "slight-right"],
  38: ["merge", "slight-left"],
};

const LANE_BITS: [number, Direction][] = [
  [2, "straight"],
  [4, "sharp-left"],
  [8, "left"],
  [16, "slight-left"],
  [32, "slight-right"],
  [64, "right"],
  [128, "sharp-right"],
  [256, "uturn"],
];

function parseTrip(trip: ValhallaTrip, index: number): Draft {
  const coords: LngLat[] = [];
  const marks: { m: ValhallaManeuver; at: number; lastLeg: boolean }[] = [];
  trip.legs.forEach((leg, l) => {
    const shape = decodePolyline(leg.shape);
    const base = coords.length ? coords.length - 1 : 0;
    for (const c of coords.length ? shape.slice(1) : shape) coords.push(c);
    for (const m of leg.maneuvers) marks.push({ m, at: base + m.begin_shape_index, lastLeg: l === trip.legs.length - 1 });
  });
  const cum = new Path(coords).cum;
  const steps: Step[] = [];
  for (const { m, at, lastLeg } of marks) {
    let [kind, dir] = V[m.type] ?? (["continue", "straight"] as [ManeuverKind, Direction]);
    if (kind === "depart" && steps.length) continue;
    if (kind === "arrive") {
      dir = "straight";
      if (!lastLeg) kind = "stop";
    }
    const names = m.begin_street_names ?? m.street_names ?? [];
    const lanes = m.lanes?.map(
      (l): Lane => ({
        dirs: LANE_BITS.filter(([bit]) => l.directions & bit).map(([, d]) => d),
        valid: Boolean(l.valid || l.active),
      }),
    );
    steps.push({
      kind,
      dir,
      name: names[0] ?? "",
      ref: names[1] ?? "",
      at: cum[Math.min(at, cum.length - 1)],
      exit: m.roundabout_exit_count,
      lanes: lanes?.some((l) => l.valid) ? lanes : undefined,
    });
  }
  // summary.length vem em km (units: "kilometers").
    return { id: `valhalla-${index}`, provider: "Valhalla", coords, duration: trip.summary.time, distance: trip.summary.length ? trip.summary.length * 1000 : undefined, steps };
}

async function valhalla(req: RouteRequest): Promise<Draft[]> {
  const data = await fetchJson<ValhallaResponse>(`${VALHALLA}/route`, {
    ttl: 300,
    timeout: 20000,
    body: {
      locations: req.points.map(([lon, lat], i) => ({
        lat,
        lon,
        type: i === 0 || i === req.points.length - 1 ? "break" : "break_through",
      })),
      costing: "auto",
      alternates: req.points.length === 2 ? 2 : 0,
      units: "kilometers",
      turn_lanes: true,
      // Priorizar BRs/rodovias federais: use_highways no máximo (salvo evitar rodovia).
      costing_options: { auto: { use_tolls: req.avoidTolls ? 0 : 0.7, use_highways: req.avoidHighways ? 0 : 1, use_primary: 1, use_tracks: req.avoidUnpaved === false ? 0.5 : 0 } },
    },
  });
  const trips = [data.trip, ...(data.alternates ?? []).map((a) => a.trip)].filter((t): t is ValhallaTrip => Boolean(t));
  return trips.map(parseTrip);
}

/* --------------------------- Atributos das vias --------------------------- */

type TraceEdge = {
  end_shape_index: number;
  speed?: number;
  speed_limit?: number | "unlimited";
  toll?: boolean;
  tunnel?: boolean;
  bridge?: boolean;
  surface?: string;
  lane_count?: number;
  end_node?: { elapsed_time?: number };
};

const ROUGH = new Set(["compacted", "dirt", "gravel", "path", "impassable"]);
const TRACE_FIELDS = [
  "edge.end_shape_index",
  "edge.speed",
  "edge.speed_limit",
  "edge.toll",
  "edge.tunnel",
  "edge.bridge",
  "edge.surface",
  "edge.lane_count",
  "node.elapsed_time",
];

/** Casa a rota com a malha viária e devolve limites, pedágios, túneis, piso e tempos. */
async function roadSpans(path: Path): Promise<RoadSpan[] | null> {
  if (path.length > 700000) return null;
  const spans: RoadSpan[] = [];
  let start = 0;
  let baseTime = 0;
  try {
    while (start < path.coords.length - 1) {
      let end = start + 1;
      while (end < path.coords.length - 1 && path.cum[end] - path.cum[start] < 150000) end++;
      const data = await fetchJson<{ edges?: TraceEdge[] }>(`${VALHALLA}/trace_attributes`, {
        ttl: 1800,
        timeout: 15000,
        body: {
          encoded_polyline: encodePolyline(path.coords.slice(start, end + 1)),
          costing: "auto",
          shape_match: "map_snap",
          filters: { attributes: TRACE_FIELDS, action: "include" },
        },
      });
      if (!data.edges?.length) return null;
      let last = 0;
      for (const e of data.edges) {
        const from = spans.length ? spans[spans.length - 1].to : 0;
        const to = path.cum[Math.min(path.coords.length - 1, start + e.end_shape_index)];
        last = e.end_node?.elapsed_time ?? last;
        const next: RoadSpan = {
          from,
          to,
          limit: typeof e.speed_limit === "number" && e.speed_limit > 0 ? e.speed_limit : null,
          speed: e.speed ?? 40,
          toll: Boolean(e.toll),
          tunnel: Boolean(e.tunnel),
          bridge: Boolean(e.bridge),
          unpaved: ROUGH.has(e.surface ?? ""),
          lanes: e.lane_count ?? 1,
          t: Math.round(baseTime + last),
        };
        const prev = spans[spans.length - 1];
        const same =
          prev &&
          prev.limit === next.limit &&
          prev.speed === next.speed &&
          prev.toll === next.toll &&
          prev.tunnel === next.tunnel &&
          prev.bridge === next.bridge &&
          prev.unpaved === next.unpaved &&
          prev.lanes === next.lanes;
        if (same) {
          prev.to = to;
          prev.t = next.t;
        } else if (to > from) spans.push(next);
      }
      baseTime += last;
      start = end;
    }
  } catch {
    return null;
  }
  if (spans.length) spans[spans.length - 1].to = path.length;
  // Passagens curtas sob prédios vêm marcadas como túnel no mapa; não são túneis de verdade.
  for (let i = 0; i < spans.length; i++) {
    if (!spans[i].tunnel) continue;
    let j = i;
    while (j + 1 < spans.length && spans[j + 1].tunnel) j++;
    if (spans[j].to - spans[i].from < 70) for (let k = i; k <= j; k++) spans[k].tunnel = false;
    i = j;
  }
  return spans;
}

/* -------------------------------- Seleção -------------------------------- */

type Weights = { time: number; km: number; risk: number; toll: number; surface: number };
const WEIGHTS: Record<Profile, Weights> = {
  equilibrada: { time: 1, km: 0.12, risk: 1, toll: 4, surface: 1.5 },
  rapida: { time: 1, km: 0.02, risk: 0.4, toll: 0, surface: 0.6 },
  segura: { time: 0.7, km: 0.08, risk: 2.6, toll: 2, surface: 3 },
  economica: { time: 0.5, km: 0.7, risk: 0.8, toll: 14, surface: 1.5 },
};

function similar(a: Path, b: Path): boolean {
  if (Math.abs(a.length - b.length) / Math.max(a.length, b.length) > 0.05) return false;
  let close = 0;
  const n = 24;
  for (let i = 1; i < n; i++) if (b.snap(a.at((a.length * i) / n)).offset < 60) close++;
  return close / (n - 1) > 0.9;
}

function viaOf(steps: Step[], total: number): string {
  const lengths = new Map<string, number>();
  steps.forEach((s, i) => {
    const label = s.ref || s.name;
    if (label) lengths.set(label, (lengths.get(label) ?? 0) + ((steps[i + 1]?.at ?? total) - s.at));
  });
  return [...lengths.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name]) => name)
    .join(" e ");
}

const sumKm = (spans: RoadSpan[] | null, pick: (s: RoadSpan) => boolean) =>
  spans ? spans.reduce((acc, s) => acc + (pick(s) ? s.to - s.from : 0), 0) / 1000 : null;

export async function computeRoutes(req: RouteRequest): Promise<RoutesResponse> {
  let straight = 0;
  for (let i = 1; i < req.points.length; i++) straight += distance(req.points[i - 1], req.points[i]);
  if (straight < 15) throw new HttpError(400, "Origem e destino são praticamente o mesmo ponto.");
  if (straight > 3000000) throw new HttpError(400, "A rota passa de 3.000 km. Divida a viagem em etapas.");

  const warnings: string[] = [];
  // O OSRM público não aceita restrições; ele só concorre quando não há nenhuma.
  const [a, b] = await Promise.allSettled([req.avoidHighways ? Promise.resolve([]) : osrm(req), valhalla(req)]);
  const drafts = [
    ...(b.status === "fulfilled" ? b.value : []),
    ...(a.status === "fulfilled" ? a.value : []),
  ].filter((d) => d.coords.length > 1);
  if (!drafts.length) {
    if (a.status === "rejected" && b.status === "rejected")
      throw new HttpError(502, "Os servidores de rota não responderam. Tente de novo em instantes.");
    throw new HttpError(404, "Não há rota de carro entre esses pontos.");
  }
  if (a.status === "rejected") warnings.push("OSRM não respondeu; rotas calculadas só pelo Valhalla.");
  if (b.status === "rejected") warnings.push("Valhalla não respondeu; rotas calculadas só pelo OSRM.");

  const unique: { draft: Draft; path: Path }[] = [];
  for (const draft of drafts) {
    const path = new Path(draft.coords);
    if (unique.length < 4 && !unique.some((u) => similar(u.path, path))) unique.push({ draft, path });
  }

  const [spansList, live] = await Promise.all([
    Promise.all(unique.map((u) => roadSpans(u.path))),
    incidentsIn(unique.flatMap((u) => boxesAlong(u.path))),
  ]);
  const w = WEIGHTS[req.profile];

  let options = unique.map(({ draft, path }, i): RouteOption => {
    const spans = spansList[i];
    // O tempo oficial é o do motor de rotas (OSRM/Valhalla). O elapsed_time do
    // trace_attributes usa velocidades padrão baixas onde falta maxspeed no OSM
    // e inflava a viagem (Criciúma→Florianópolis virava 4–6 h em vez de ~3 h).
    // Os trechos só distribuem esse tempo ao longo do caminho (para o ETA).
    const duration = draft.duration;
    if (spans?.length) {
      const raw = spans[spans.length - 1].t;
      if (raw > 0) {
        let prev = 0;
        for (const span of spans) {
          span.t = Math.max(prev, Math.round((span.t / raw) * duration));
          prev = span.t;
        }
        spans[spans.length - 1].t = Math.round(duration);
      }
    }
    // Distância oficial do motor: somar a linha desenhada corta as curvas
    // (geometria simplificada) e subcontava a viagem em vários km.
    const official = draft.distance;
    const routeDistance =
      official && official > path.length * 0.85 && official < path.length * 1.2 ? official : path.length;
    const maneuvers = draft.steps.filter(needsPrompt).map((s) => s.at);
    const curves = detectCurves(path, maneuvers, spans);
    const incidents = onRoute(live.items, path);
    const delay = incidents.reduce((s, x) => s + x.delayS, 0);
    const tollKm = sumKm(spans, (s) => s.toll);
    const unpavedKm = sumKm(spans, (s) => s.unpaved);
    const risky = curves.filter((c) => c.dangerous).length;
    const reported = incidents.filter((x) => !x.delayS);
    const factors: RouteOption["factors"] = [
      { label: "Tempo", value: fmtDuration(duration + delay), penalty: ((duration + delay) / 60) * w.time },
      { label: "Distância", value: fmtDistance(routeDistance), penalty: (routeDistance / 1000) * w.km },
      {
        label: "Curvas fechadas",
        value: risky ? `${risky} no trajeto` : "Nenhuma relevante",
        penalty: Math.min(risky, 60) * 0.35 * w.risk,
      },
      {
        label: "Alertas",
        value: incidents.length ? `${incidents.length} no trajeto` : "Nenhum registrado",
        penalty: reported.reduce((s, x) => s + x.severity * (x.type === "interdicao" ? 12 : 1.5), 0) * w.risk,
      },
      {
        label: "Pedágio",
        value: tollKm === null ? "Sem dados" : tollKm > 0 ? "Tem pedágio" : "Sem pedágio",
        penalty: tollKm ? w.toll : 0,
      },
      {
        label: "Piso",
        value: unpavedKm === null ? "Sem dados" : unpavedKm > 0.1 ? `${unpavedKm.toFixed(1).replace(".", ",")} km sem asfalto` : "Pavimentado",
        penalty: (unpavedKm ?? 0) * w.surface,
      },
    ];
    return {
      id: draft.id,
      provider: draft.provider,
      via: viaOf(draft.steps, path.length),
      coords: draft.coords,
      distance: routeDistance,
      duration,
      delay,
      steps: draft.steps,
      spans,
      curves,
      incidents,
      tollKm,
      unpavedKm,
      score: 0,
      factors,
      tags: [],
    };
  });

  if (req.avoidTolls) {
    const free = options.filter((o) => o.tollKm === 0);
    if (free.length) options = free;
    else
      warnings.push(
        options.some((o) => o.tollKm === null)
          ? "Não foi possível confirmar os pedágios em todas as rotas."
          : "Não encontramos rota sem pedágio para esse destino.",
      );
  }

  const cost = (o: RouteOption) => o.factors.reduce((s, f) => s + f.penalty, 0);
  options.sort((x, y) => cost(x) - cost(y));
  options = options.slice(0, 3);
  const best = cost(options[0]);
  const time = (o: RouteOption) => o.duration + o.delay;
  for (const o of options) o.score = Math.round((100 * best) / cost(o));
  if (options.length > 1) {
    const min = (f: (o: RouteOption) => number) => options.reduce((p, o) => (f(o) < f(p) ? o : p));
    min(time).tags.push("Mais rápida");
    min((o) => o.distance).tags.push("Mais curta");
    if (options.some((o) => o.tollKm)) options.filter((o) => o.tollKm === 0).forEach((o) => o.tags.push("Sem pedágio"));
  }
  return { routes: options, traffic: live.traffic, warnings };
}
