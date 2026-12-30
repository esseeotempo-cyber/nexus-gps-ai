import { and, between, desc, gt } from "drizzle-orm";
import { db } from "@/db";
import { incidents } from "@/db/schema";
import { Path } from "@/lib/geo";
import type { Incident, IncidentType, LngLat, TrafficStatus } from "@/lib/types";
import { fetchJson } from "./http";

export type BBox = { minLng: number; minLat: number; maxLng: number; maxLat: number };

export function bboxOf(coords: LngLat[], pad = 0.01): BBox {
  let minLng = 180;
  let minLat = 90;
  let maxLng = -180;
  let maxLat = -90;
  for (const [lng, lat] of coords) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return { minLng: minLng - pad, minLat: minLat - pad, maxLng: maxLng + pad, maxLat: maxLat + pad };
}

async function community(b: BBox): Promise<Incident[]> {
  const rows = await db
    .select()
    .from(incidents)
    .where(
      and(
        gt(incidents.expiresAt, new Date()),
        between(incidents.lat, b.minLat, b.maxLat),
        between(incidents.lng, b.minLng, b.maxLng),
      ),
    )
    .orderBy(desc(incidents.createdAt))
    .limit(300);
  return rows.map((r) => ({
    id: r.id,
    type: r.type as IncidentType,
    severity: r.severity,
    description: r.description,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    source: "Comunidade NEXUS",
    reportedAt: r.createdAt.toISOString(),
    delayS: 0,
  }));
}

const TOMTOM_TYPES: Record<number, IncidentType> = {
  1: "acidente",
  4: "alagamento",
  6: "congestionamento",
  7: "interdicao",
  8: "interdicao",
  9: "obra",
  11: "alagamento",
};

type TomTomResponse = {
  incidents?: {
    geometry: { type: "Point" | "LineString"; coordinates: LngLat | LngLat[] };
    properties: {
      id: string;
      iconCategory: number;
      magnitudeOfDelay: number;
      events?: { description: string }[];
      from?: string;
      startTime?: string;
      delay?: number;
    };
  }[];
};

async function tomtom(b: BBox, key: string): Promise<Incident[]> {
  const fields =
    "{incidents{geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,startTime,delay}}}";
  const url =
    `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(key)}` +
    `&bbox=${b.minLng},${b.minLat},${b.maxLng},${b.maxLat}&fields=${encodeURIComponent(fields)}&language=pt-PT&timeValidityFilter=present`;
  const data = await fetchJson<TomTomResponse>(url, { ttl: 90, timeout: 8000 });
  return (data.incidents ?? []).map((i) => {
    const c = i.geometry.type === "Point" ? (i.geometry.coordinates as LngLat) : (i.geometry.coordinates as LngLat[])[0];
    const p = i.properties;
    return {
      id: `tt-${p.id}`,
      type: TOMTOM_TYPES[p.iconCategory] ?? "perigo",
      severity: Math.min(3, Math.max(1, p.magnitudeOfDelay || 1)),
      description: p.events?.map((e) => e.description).join(", ") ?? "",
      address: p.from ?? "",
      lat: c[1],
      lng: c[0],
      source: "TomTom",
      reportedAt: p.startTime ?? null,
      delayS: p.delay ?? 0,
      path: i.geometry.type === "LineString" ? (i.geometry.coordinates as LngLat[]) : undefined,
    };
  });
}

const WAZE_TYPES: Record<string, IncidentType> = {
  ACCIDENT: "acidente",
  JAM: "congestionamento",
  ROAD_CLOSED: "interdicao",
  CONSTRUCTION: "obra",
  HAZARD: "perigo",
  WEATHERHAZARD: "perigo",
};

type WazeFeed = {
  alerts?: { uuid: string; type: string; subtype?: string; street?: string; pubMillis?: number; location: { x: number; y: number } }[];
  jams?: { uuid: number | string; level: number; delay: number; street?: string; pubMillis?: number; line: { x: number; y: number }[] }[];
};

/** Feed oficial do programa Waze for Cities (acesso concedido a parceiros). */
async function waze(b: BBox, url: string): Promise<Incident[]> {
  const feed = await fetchJson<WazeFeed>(url, { ttl: 120, timeout: 8000 });
  const inside = (lng: number, lat: number) =>
    lng >= b.minLng && lng <= b.maxLng && lat >= b.minLat && lat <= b.maxLat;
  const iso = (ms?: number) => (ms ? new Date(ms).toISOString() : null);
  const out: Incident[] = [];
  for (const a of feed.alerts ?? []) {
    if (!inside(a.location.x, a.location.y)) continue;
    const type = a.subtype === "HAZARD_ON_ROAD_CONSTRUCTION" ? "obra" : (WAZE_TYPES[a.type] ?? "perigo");
    out.push({
      id: `wz-${a.uuid}`,
      type,
      severity: type === "acidente" || type === "interdicao" ? 3 : 2,
      description: "",
      address: a.street ?? "",
      lat: a.location.y,
      lng: a.location.x,
      source: "Waze for Cities",
      reportedAt: iso(a.pubMillis),
      delayS: 0,
    });
  }
  for (const j of feed.jams ?? []) {
    const p = j.line[0];
    if (!p || !inside(p.x, p.y)) continue;
    out.push({
      id: `wzj-${j.uuid}`,
      type: j.level >= 5 ? "interdicao" : "congestionamento",
      severity: Math.min(3, Math.max(1, Math.round(j.level / 1.6))),
      description: "",
      address: j.street ?? "",
      lat: p.y,
      lng: p.x,
      source: "Waze for Cities",
      reportedAt: iso(j.pubMillis),
      delayS: Math.max(0, j.delay),
      path: j.line.map((point) => [point.x, point.y] as LngLat),
    });
  }
  return out;
}

export async function incidentsIn(boxes: BBox[]): Promise<{ items: Incident[]; traffic: TrafficStatus }> {
  const traffic: TrafficStatus = { live: false, sources: [], failed: [] };
  const found = new Map<string, Incident>();
  const add = (list: Incident[]) => list.forEach((i) => found.set(i.id, i));

  // Community incidents are an optional enrichment. A missing/unavailable
  // database must not turn an otherwise valid route request into a 500.
  const jobs: Promise<void>[] = [
    Promise.all(boxes.map(community))
      .then((r) => r.forEach(add))
      .catch(() => {
        traffic.failed.push("Comunidade NEXUS");
      }),
  ];
  const provider = (name: string, run: () => Promise<Incident[][]>) => {
    jobs.push(
      run()
        .then((r) => {
          r.forEach(add);
          traffic.live = true;
          traffic.sources.push(name);
        })
        .catch((error: unknown) => {
          // Motivo nos logs do servidor (sem a chave) para diagnosticar fonte fora do ar.
          console.error(`Trânsito: fonte ${name} falhou.`, error instanceof Error ? error.message : error);
          traffic.failed.push(name);
        }),
    );
  };
  const ttKey = process.env.TOMTOM_API_KEY?.trim() || process.env["Tom tom apik"]?.trim();
  if (ttKey) provider("TomTom", () => Promise.all(boxes.map((b) => tomtom(b, ttKey))));
  const wzUrl = process.env.WAZE_FEED_URL?.trim();
  if (wzUrl) provider("Waze for Cities", () => Promise.all(boxes.map((b) => waze(b, wzUrl))));
  // Sem chave do TomTom nem feed do Waze não existe trânsito ao vivo: só os
  // alertas da comunidade. O cliente usa isto para dizer a verdade na tela
  // ("não configurado") em vez de fingir que consultou e não achou nada.
  traffic.configured = Boolean(ttKey || wzUrl);
  await Promise.all(jobs);
  traffic.updatedAt = new Date().toISOString();
  return { items: [...found.values()], traffic };
}

/** Caixas de até ~60 km ao longo da rota, para não consultar áreas enormes. */
export function boxesAlong(path: Path): BBox[] {
  const chunk = Math.max(60000, path.length / 8);
  const boxes: BBox[] = [];
  for (let d = 0; d < path.length; d += chunk) boxes.push(bboxOf(path.slice(d, d + chunk), 0.003));
  return boxes;
}

export function onRoute(items: Incident[], path: Path, maxOffset = 70): Incident[] {
  const out: Incident[] = [];
  for (const i of items) {
    const s = path.snap([i.lng, i.lat]);
    if (s.offset <= maxOffset) out.push({ ...i, at: s.at });
  }
  return out.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}
