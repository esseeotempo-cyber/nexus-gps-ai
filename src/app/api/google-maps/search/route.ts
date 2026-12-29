import { z } from "zod";
import { handle, HttpError, rateLimit, readBody } from "@/lib/server/http";

const schema = z.object({
  query: z.string().trim().min(2, "Digite ao menos 2 caracteres.").max(180),
});

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state?: string;
    country?: string;
    type?: string;
    osm_key?: string;
    osm_value?: string;
  };
};

export const POST = handle(async (req: Request) => {
  rateLimit(req, "osm-place-search", 15, 60);
  const { query } = await readBody(req, schema);

  let response: Response;
  try {
    const url = new URL("https://photon.komoot.io/api/");
    url.searchParams.set("q", query);
    url.searchParams.set("limit", "10");
    url.searchParams.set("lang", "pt");
    response = await fetch(url, {
      headers: { "Accept": "application/json", "User-Agent": "NEXUS-GPS-AI/1.0 (OpenStreetMap place search)" },
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
  } catch {
    throw new HttpError(502, "O serviço gratuito de pesquisa OSM está temporariamente indisponível.");
  }

  if (!response.ok) {
    throw new HttpError(502, "Não foi possível consultar o OpenStreetMap neste momento.");
  }

  const data = await response.json() as { features?: PhotonFeature[] };
  const places = (data.features ?? []).map((feature) => {
    const p = feature.properties ?? {};
    const coordinates = feature.geometry?.coordinates;
    const address = [
      [p.street, p.housenumber].filter(Boolean).join(", "),
      p.postcode,
      p.city ?? p.town ?? p.village ?? p.county,
      p.state,
      p.country,
    ].filter(Boolean).join(", ");
    const id = `${p.osm_type ?? "osm"}-${p.osm_id ?? ""}`;
    const category = [p.osm_key, p.osm_value ?? p.type].filter(Boolean).join(" · ") || null;
    return {
      id,
      name: p.name ?? "Local sem nome",
      address,
      latitude: coordinates?.[1] ?? null,
      longitude: coordinates?.[0] ?? null,
      category,
      mapsUrl: coordinates
        ? `https://www.openstreetmap.org/?mlat=${coordinates[1]}&mlon=${coordinates[0]}#map=18/${coordinates[1]}/${coordinates[0]}`
        : null,
    };
  });

  return Response.json({ places, source: "OpenStreetMap / Photon" });
});
