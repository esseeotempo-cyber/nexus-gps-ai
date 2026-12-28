import { z } from "zod";
import { Path } from "@/lib/geo";
import { boxesAlong } from "@/lib/server/traffic";
import { fetchJson, handle, rateLimit, readBody } from "@/lib/server/http";
import type { LngLat } from "@/lib/types";

const schema = z.object({
  coords: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(2).max(12000),
});

type OverpassResponse = {
  elements?: {
    type: string;
    id: number;
    lat?: number;
    lon?: number;
    center?: { lat: number; lon: number };
    tags?: Record<string, string>;
  }[];
};

export const GET = handle(async (req: Request) => {
  rateLimit(req, "speed-cameras-nearby", 12);
  const url = new URL(req.url);
  const lat = Number(url.searchParams.get("lat"));
  const lng = Number(url.searchParams.get("lng"));
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) return Response.json({ error: "Coordenadas inválidas." }, { status: 400 });
  const radiusM = 1800;
  const dLat = radiusM / 110574;
  const dLng = radiusM / (111320 * Math.max(0.15, Math.cos((lat * Math.PI) / 180)));
  const query = `[out:json][timeout:12];node["highway"="speed_camera"](${lat-dLat},${lng-dLng},${lat+dLat},${lng+dLng});out body;`;
  const data = await fetchJson<OverpassResponse>(`https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`, { ttl: 900, timeout: 15000 });
  const meters = (a: number, b: number) => {
    const rad = Math.PI / 180, d1 = (a - lat) * rad, d2 = (b - lng) * rad;
    const h = Math.sin(d1 / 2) ** 2 + Math.cos(lat * rad) * Math.cos(a * rad) * Math.sin(d2 / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  };
  const items = (data.elements ?? []).flatMap((element) => {
    const cameraLat = element.lat ?? element.center?.lat, cameraLng = element.lon ?? element.center?.lon;
    if (cameraLat === undefined || cameraLng === undefined) return [];
    const distanceM = Math.round(meters(cameraLat, cameraLng));
    if (distanceM > radiusM) return [];
    return [{ id: `osm-camera-${element.id}`, lat: cameraLat, lng: cameraLng, name: element.tags?.name ?? "Radar de velocidade", maxspeed: element.tags?.maxspeed ?? null, at: 0, distanceM }];
  }).sort((a, b) => a.distanceM - b.distanceM);
  return Response.json(items);
});
export const POST = handle(async (req: Request) => {
  rateLimit(req, "speed-cameras", 12);
  const { coords } = await readBody(req, schema);
  const path = new Path(coords as LngLat[]);
  const boxes = boxesAlong(path);
  const batches = await Promise.all(boxes.map(async (box) => {
    const query = `[out:json][timeout:12];node["highway"="speed_camera"](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});out body;`;
    const url = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`;
    const data = await fetchJson<OverpassResponse>(url, { ttl: 900, timeout: 15000 });
    return data.elements ?? [];
  }));
  const unique = new Map<string, { id: string; lat: number; lng: number; name: string; maxspeed: string | null; at: number }>();
  for (const element of batches.flat()) {
    const lat = element.lat ?? element.center?.lat;
    const lng = element.lon ?? element.center?.lon;
    if (lat === undefined || lng === undefined) continue;
    const snapped = path.snap([lng, lat], 0, path.length);
    if (snapped.offset > 100) continue;
    const tags = element.tags ?? {};
    unique.set(String(element.id), {
      id: `osm-camera-${element.id}`,
      lat,
      lng,
      name: tags.name ?? "Radar de velocidade",
      maxspeed: tags.maxspeed ?? null,
      at: snapped.at,
    });
  }
  return Response.json([...unique.values()].sort((a, b) => a.at - b.at));
});
