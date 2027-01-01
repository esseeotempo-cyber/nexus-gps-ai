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

export const POST = handle(async (req: Request) => {
  rateLimit(req, "speed-cameras", 12);
  const { coords } = await readBody(req, schema);
  const path = new Path(coords as LngLat[]);
  const boxes = boxesAlong(path);
  const mirrors = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.nchc.org.tw/api/interpreter",
  ];
  const batches = await Promise.all(boxes.map(async (box) => {
    const query = `[out:json][timeout:12];node["highway"="speed_camera"](${box.minLat},${box.minLng},${box.maxLat},${box.maxLng});out body;`;
    let lastError: unknown = null;
    for (const mirror of mirrors) {
      try {
        const url = `${mirror}?data=${encodeURIComponent(query)}`;
        const data = await fetchJson<OverpassResponse>(url, { ttl: 900, timeout: 15000 });
        return data.elements ?? [];
      } catch (err) {
        lastError = err;
      }
    }
    console.error("Radares: todas as fontes Overpass falharam.", lastError);
    return [];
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
  // Radares dos dois sentidos costumam ser dois nós a poucos metros um do
  // outro no OSM. Na mesma rota isso virava marcador e aviso duplicados:
  // mantém só um por trecho curto com o mesmo limite.
  const sorted = [...unique.values()].sort((a, b) => a.at - b.at);
  const deduped = sorted.filter(
    (camera, index) =>
      index === 0 || camera.at - sorted[index - 1].at > 35 || camera.maxspeed !== sorted[index - 1].maxspeed,
  );
  return Response.json(deduped);
});
