import { distance, Path } from "@/lib/geo";
import type { LngLat, PlaceHit, Poi, PoiCategory, StreetPhoto } from "@/lib/types";
import { fetchJson } from "./http";

const PHOTON = process.env.PHOTON_URL || "https://photon.komoot.io";
const GEOAPIFY_KEY = process.env.GEOAPIFY_API_KEY;

function photonUrl(path: string, params: URLSearchParams) {
  const base = PHOTON.replace(/\/+$/, "");
  const url = new URL(`${base}/${path.replace(/^\/+/, "")}`);
  url.search = params.toString();
  return url.toString();
}

type GeoapifyFeature = {
  properties: {
    place_id?: string;
    osm_type?: string;
    osm_id?: number;
    name?: string;
    housenumber?: string;
    street?: string;
    suburb?: string;
    district?: string;
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    country?: string;
    formatted?: string;
    result_type?: string;
  };
  geometry: { coordinates: LngLat };
};

function geoapifyHit(f: GeoapifyFeature): PlaceHit {
  const p = f.properties;
  const street = [p.street, p.housenumber].filter(Boolean).join(", ");
  const name = p.name || street || p.city || p.town || p.village || p.formatted || "Ponto no mapa";
  const detail = [street, p.suburb, p.district, p.city || p.town || p.village, p.state, p.country]
    .filter((v, i, arr) => v && v !== name && arr.indexOf(v) === i)
    .join(", ");
  return {
    id: String(p.place_id || (p.osm_type && p.osm_id ? `${p.osm_type}${p.osm_id}` : `${f.geometry.coordinates[0]},${f.geometry.coordinates[1]}`)),
    name,
    detail: detail || p.formatted || "",
    lat: f.geometry.coordinates[1],
    lng: f.geometry.coordinates[0],
    category: p.result_type,
  };
}

async function geoapifySearch(q: string, near?: LngLat): Promise<PlaceHit[]> {
  if (!GEOAPIFY_KEY) throw new Error("GEOAPIFY_API_KEY não configurada.");
  const params = new URLSearchParams({ text: q, format: "geojson", limit: "7", lang: "pt", apiKey: GEOAPIFY_KEY });
  if (near) params.set("bias", `proximity:${near[0]},${near[1]}`);
  const data = await fetchJson<{ features?: GeoapifyFeature[] }>(
    `https://api.geoapify.com/v1/geocode/autocomplete?${params.toString()}`,
    { ttl: 3600, timeout: 8000 },
  );
  return (data.features ?? []).map(geoapifyHit);
}

async function geoapifyReverse(p: LngLat): Promise<PlaceHit | null> {
  if (!GEOAPIFY_KEY) return null;
  const params = new URLSearchParams({
    lat: p[1].toFixed(6), lon: p[0].toFixed(6), format: "geojson", apiKey: GEOAPIFY_KEY, lang: "pt",
  });
  const data = await fetchJson<{ features?: GeoapifyFeature[] }>(
    `https://api.geoapify.com/v1/geocode/reverse?${params.toString()}`,
    { ttl: 3600, timeout: 8000 },
  );
  return data.features?.[0] ? geoapifyHit(data.features[0]) : null;
}

type PhotonFeature = {
  geometry: { coordinates: LngLat };
  properties: {
    osm_type: string;
    osm_id: number;
    osm_key: string;
    osm_value: string;
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    city?: string;
    state?: string;
    country?: string;
  };
};

function toHit(f: PhotonFeature): PlaceHit {
  const p = f.properties;
  const street = p.street ? `${p.street}${p.housenumber ? `, ${p.housenumber}` : ""}` : "";
  const name = p.name || street || p.city || "Ponto no mapa";
  const detail = [street, p.district, p.city, p.state, p.country]
    .filter((v, i, arr) => v && v !== name && arr.indexOf(v) === i)
    .join(", ");
  return {
    id: `${p.osm_type}${p.osm_id}`,
    name,
    detail,
    lat: f.geometry.coordinates[1],
    lng: f.geometry.coordinates[0],
    category: p.osm_value,
  };
}

export async function geocode(q: string, near?: LngLat): Promise<PlaceHit[]> {
  const coords = q.match(/^\s*(-?\d{1,2}\.\d+)\s*[,; ]\s*(-?\d{1,3}\.\d+)\s*$/);
  if (coords) {
    const lat = Number(coords[1]);
    const lng = Number(coords[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
      return [{ id: q, name: "Coordenadas", detail: `${lat}, ${lng}`, lat, lng }];
  }

  let hits: PlaceHit[] = [];
  let geoapifyError: unknown;
  let photonError: unknown;

  // Prioriza o Geoapify quando a chave está configurada: costuma oferecer
  // melhor cobertura de endereços, números e vias urbanas no Brasil.
  if (GEOAPIFY_KEY) {
    try {
      hits = await geoapifySearch(q, near);
    } catch (error) {
      geoapifyError = error;
    }
  }

  // Photon/OpenStreetMap permanece como provedor principal sem chave e como
  // contingência quando o Geoapify falha ou não encontra resultados.
  if (!hits.length) {
    try {
      const params = new URLSearchParams({ q, limit: "10", lang: "default" });
      if (near && Number.isFinite(near[0]) && Number.isFinite(near[1]) && Math.abs(near[0]) <= 180 && Math.abs(near[1]) <= 90) {
        params.set("lon", near[0].toFixed(3));
        params.set("lat", near[1].toFixed(3));
        params.set("location_bias_scale", "0.4");
      }
      const data = await fetchJson<{ features: PhotonFeature[] }>(
        photonUrl("api/", params),
        { ttl: 3600, timeout: 8000 },
      );
      hits = (data.features ?? []).map(toHit);
    } catch (error) {
      photonError = error;
    }
  }

  // Se ambos os provedores falharem, devolve erro 502 em vez de uma lista vazia
  // que aparenta ser uma busca válida sem resultados.
  if (!hits.length && (photonError || geoapifyError)) throw photonError ?? geoapifyError;

  const seen = new Set<string>();
  const unique = hits.filter((h) => {
    const key = `${h.name}|${h.detail}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  // "Florianópolis" deve cair na cidade, não na Região Geográfica Intermediária
  // (cujo centroide alongava a rota). Nome exato primeiro; cidade antes de região.
  const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const wanted = norm(q);
  const rank = (h: PlaceHit) => {
    const cat = h.category ?? "";
    let score = 0;
    if (norm(h.name) === wanted) score -= 100;
    else if (norm(h.name).startsWith(wanted)) score -= 40;
    if (["city", "town", "village", "municipality"].includes(cat)) score -= 30;
    if (["state", "region", "county", "province", "country"].includes(cat)) score += 60;
    if (/regi(a|ã)o|intermedi|metropolitan/i.test(h.name)) score += 60;
    return score;
  };
  return unique
    .map((h, i) => ({ h, i, r: rank(h) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.h);
}

export async function reverse(p: LngLat): Promise<PlaceHit | null> {
  try {
    const params = new URLSearchParams({ lon: p[0].toFixed(6), lat: p[1].toFixed(6), limit: "1" });
    const data = await fetchJson<{ features: PhotonFeature[] }>(
      photonUrl("reverse", params),
      { ttl: 3600, timeout: 8000 },
    );
    if (data.features?.[0]) return toHit(data.features[0]);
  } catch (error) {
    if (!GEOAPIFY_KEY) throw error;
  }
  return geoapifyReverse(p);
}

export const POI_TAGS: Record<PoiCategory, string[]> = {
  fuel: ["amenity:fuel"],
  restaurant: ["amenity:restaurant"],
  cafe: ["amenity:cafe"],
  hotel: ["tourism:hotel"],
  pharmacy: ["amenity:pharmacy"],
  hospital: ["amenity:hospital"],
  parking: ["amenity:parking"],
  charging: ["amenity:charging_station"],
  repair: ["shop:car_repair", "shop:tyres"],
  snack: ["amenity:fast_food", "amenity:food_court"],
  // Bases de atendimento da concessionária e áreas de serviço/descanso da rodovia.
  help: ["highway:services", "highway:rest_area"],
  toilets: ["amenity:toilets"],
};

const POI_FALLBACK_NAME: Partial<Record<PoiCategory, string>> = {
  help: "Posto de ajuda da rodovia",
  toilets: "Banheiro",
  snack: "Lanchonete",
  fuel: "Posto de combustível",
};

async function poisNear(p: LngLat, category: PoiCategory, radiusKm: number, limit: number): Promise<Poi[]> {
  const lists = await Promise.all(POI_TAGS[category].map(async (tag) => {
    const params = new URLSearchParams({
      lon: p[0].toFixed(4), lat: p[1].toFixed(4), radius: String(radiusKm), limit: String(limit), osm_tag: tag,
    });
    const data = await fetchJson<{ features: PhotonFeature[] }>(
      photonUrl("reverse", params),
      { ttl: 1800, timeout: 8000 },
    );
    return data.features.map((f) => {
      const hit = toHit(f);
      // Banheiros e bases de ajuda muitas vezes não têm nome no OSM.
      if (!f.properties.name && POI_FALLBACK_NAME[category]) hit.name = POI_FALLBACK_NAME[category]!;
      if (category === "help" && !hit.detail) hit.detail = "Base da concessionária — café, banheiro e internet";
      return { ...hit, category, distance: distance(p, f.geometry.coordinates) };
    }).filter((poi) => poi.name && poi.name !== "Ponto no mapa");
  }));
  const found = new Map<string, Poi>();
  for (const poi of lists.flat()) if (!found.has(poi.id)) found.set(poi.id, poi);
  return [...found.values()];
}

/** Busca perto do ponto atual ou ao longo dos próximos quilômetros da rota. */
export async function findPois(category: PoiCategory, at: LngLat, ahead?: LngLat[]): Promise<Poi[]> {
  if (!ahead || ahead.length < 2) return (await poisNear(at, category, 8, 12)).sort((a, b) => a.distance - b.distance);
  const path = new Path(ahead);
  const span = Math.min(path.length, 60000);
  const count = Math.min(6, Math.max(1, Math.ceil(span / 9000)));
  const samples = Array.from({ length: count }, (_, i) => path.at((span * (i + 0.5)) / count));
  const radius = Math.min(6, Math.max(1.5, span / count / 1600));
  const lists = await Promise.all(samples.map((p) => poisNear(p, category, radius, 12)));
  const found = new Map<string, Poi>();
  for (const poi of lists.flat()) {
    const s = path.snap([poi.lng, poi.lat], 0, span + 2000);
    if (s.offset <= 900) found.set(poi.id, { ...poi, distance: s.at + s.offset, at: s.at });
  }
  return [...found.values()].sort((a, b) => a.distance - b.distance).slice(0, 12);
}

/* ------------------------------ Imagens de rua ----------------------------- */

type KartaPhoto = {
  id: string;
  lat: string;
  lng: string;
  heading: string | null;
  shotDate: string | null;
  imageProcUrl: string;
  imageThUrl: string;
  projection: string;
  sequenceId: string;
  sequenceIndex: string;
};

async function kartaview(p: LngLat, radius: number): Promise<StreetPhoto[]> {
  const data = await fetchJson<{ result?: { data?: KartaPhoto[] } }>(
    `https://api.kartaview.org/2.0/photo/?lat=${p[1].toFixed(5)}&lng=${p[0].toFixed(5)}&radius=${radius}&itemsPerPage=80`,
    { ttl: 86400, timeout: 9000 },
  );
  return (data.result?.data ?? [])
    .filter((x) => x.imageProcUrl?.startsWith("https://"))
    .map((x) => ({
      id: `kv-${x.id}`,
      url: x.imageProcUrl,
      thumb: x.imageThUrl,
      lat: Number(x.lat),
      lng: Number(x.lng),
      heading: x.heading ? Number(x.heading) : null,
      takenAt: x.shotDate ? x.shotDate.slice(0, 10) : null,
      panorama: x.projection === "SPHERE",
      provider: "KartaView",
      license: "CC BY-SA 4.0",
      link: `https://kartaview.org/details/${x.sequenceId}/${x.sequenceIndex}/track-info`,
      distance: distance(p, [Number(x.lng), Number(x.lat)]),
    }));
}

type MapillaryPhoto = {
  id: string;
  thumb_2048_url?: string;
  thumb_256_url?: string;
  computed_geometry?: { coordinates: LngLat };
  geometry: { coordinates: LngLat };
  captured_at?: number;
  compass_angle?: number;
  is_pano?: boolean;
};

async function mapillary(p: LngLat, radius: number, token: string): Promise<StreetPhoto[]> {
  const dLat = radius / 110574;
  const dLng = radius / (111320 * Math.cos((p[1] * Math.PI) / 180));
  const bbox = [p[0] - dLng, p[1] - dLat, p[0] + dLng, p[1] + dLat].map((v) => v.toFixed(6)).join(",");
  const data = await fetchJson<{ data?: MapillaryPhoto[] }>(
    `https://graph.mapillary.com/images?bbox=${bbox}&limit=60&fields=id,thumb_2048_url,thumb_256_url,computed_geometry,geometry,captured_at,compass_angle,is_pano`,
    { ttl: 3600, timeout: 9000, headers: { Authorization: `OAuth ${token}` } },
  );
  return (data.data ?? [])
    .filter((x) => x.thumb_2048_url)
    .map((x) => {
      const c = (x.computed_geometry ?? x.geometry).coordinates;
      return {
        id: `ml-${x.id}`,
        url: x.thumb_2048_url!,
        thumb: x.thumb_256_url ?? x.thumb_2048_url!,
        lat: c[1],
        lng: c[0],
        heading: x.compass_angle ?? null,
        takenAt: x.captured_at ? new Date(x.captured_at).toISOString().slice(0, 10) : null,
        panorama: Boolean(x.is_pano),
        provider: "Mapillary",
        license: "CC BY-SA 4.0",
        link: `https://www.mapillary.com/app/?pKey=${x.id}`,
        distance: distance(p, c),
      };
    });
}

type PanoramaxItem = {
  id: string;
  geometry: { coordinates: LngLat };
  properties: { datetime?: string; "view:azimuth"?: number; license?: string; "pers:interior_orientation"?: { field_of_view?: number } };
  assets: { sd?: { href: string }; thumb?: { href: string } };
};

async function panoramax(p: LngLat, radius: number): Promise<StreetPhoto[]> {
  const d = radius / 110574;
  const bbox = [p[0] - d, p[1] - d, p[0] + d, p[1] + d].map((v) => v.toFixed(5)).join(",");
  const data = await fetchJson<{ features?: PanoramaxItem[] }>(
    `https://api.panoramax.xyz/api/search?limit=40&bbox=${bbox}`,
    { ttl: 86400, timeout: 6000 },
  );
  return (data.features ?? [])
    .filter((f) => f.assets.sd)
    .map((f) => ({
      id: `px-${f.id}`,
      url: f.assets.sd!.href,
      thumb: f.assets.thumb?.href ?? f.assets.sd!.href,
      lat: f.geometry.coordinates[1],
      lng: f.geometry.coordinates[0],
      heading: f.properties["view:azimuth"] ?? null,
      takenAt: f.properties.datetime?.slice(0, 10) ?? null,
      panorama: f.properties["pers:interior_orientation"]?.field_of_view === 360,
      provider: "Panoramax",
      license: f.properties.license ?? "CC BY-SA 4.0",
      link: `https://api.panoramax.xyz/?pic=${f.id}`,
      distance: distance(p, f.geometry.coordinates),
    }));
}

/** Fotos reais próximas, priorizando as que olham na direção do trajeto. */
export async function streetPhotos(
  p: LngLat,
  heading: number | null,
): Promise<{ photos: StreetPhoto[]; failed: string[] }> {
  const radius = 60;
  const failed: string[] = [];
  const guard = (name: string, job: Promise<StreetPhoto[]>) =>
    job.catch(() => {
      failed.push(name);
      return [] as StreetPhoto[];
    });
  const token = process.env.MAPILLARY_TOKEN;
  const lists = await Promise.all([
    ...(token ? [guard("Mapillary", mapillary(p, radius, token))] : []),
    guard("KartaView", kartaview(p, radius)),
    guard("Panoramax", panoramax(p, radius)),
  ]);
  const score = (x: StreetPhoto) => {
    const off =
      heading === null || x.heading === null || x.panorama
        ? 40
        : Math.abs(((x.heading - heading + 540) % 360) - 180);
    return x.distance + off * 0.8;
  };
  const photos = lists
    .flat()
    .filter((x) => x.distance <= 80)
    .sort((a, b) => score(a) - score(b))
    .slice(0, 12);
  return { photos, failed };
}

/* ---------------------------------- Clima ---------------------------------- */

const WMO: [number[], string][] = [
  [[0], "céu limpo"],
  [[1, 2], "poucas nuvens"],
  [[3], "nublado"],
  [[45, 48], "neblina"],
  [[51, 53, 55, 56, 57], "garoa"],
  [[61, 63, 65, 66, 67], "chuva"],
  [[71, 73, 75, 77, 85, 86], "neve"],
  [[80, 81, 82], "pancadas de chuva"],
  [[95, 96, 99], "tempestade"],
];

export type WeatherHour = { time: string; temperature: number; precipitation: number; code: number; wind: number };
export type Weather = {
  temperature: number;
  label: string;
  wet: boolean;
  wind: number;
  precipitation: number;
  risk: "baixo" | "moderado" | "alto";
  advice: string;
  hours: WeatherHour[];
};

function drivingAdvice(code: number, precipitation: number, wind: number): { risk: Weather["risk"]; advice: string } {
  if ([95, 96, 99].includes(code))
    return { risk: "alto", advice: "Tempestade prevista. Se possível, adie a saída e procure um local seguro. Não pare sob árvores e evite áreas alagáveis." };
  if ([45, 48].includes(code))
    return { risk: "alto", advice: "Neblina: reduza a velocidade, use farol baixo, aumente a distância e não faça ultrapassagens." };
  if (wind >= 50)
    return { risk: "alto", advice: "Vento muito forte: reduza a velocidade e redobre a atenção em pontes, viadutos e trechos abertos." };
  if (precipitation >= 60 || [65, 67, 82, 86].includes(code))
    return { risk: "alto", advice: "Chuva forte provável: reduza a velocidade, aumente bastante a distância e evite frenagens bruscas. Nunca atravesse alagamentos." };
  if (precipitation >= 25 || code >= 51 || wind >= 35)
    return { risk: "moderado", advice: "Condições podem ficar escorregadias. Reduza a velocidade, mantenha distância maior e acenda os faróis." };
  return { risk: "baixo", advice: "Condições favoráveis no momento. Mantenha atenção às mudanças do tempo e respeite os limites da via." };
}

export async function weatherAt(p: LngLat): Promise<Weather> {
  const data = await fetchJson<{
    current: { time: string; temperature_2m: number; weather_code: number; wind_speed_10m: number };
    hourly: { time: string[]; temperature_2m: number[]; precipitation_probability: number[]; weather_code: number[]; wind_speed_10m: number[] };
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${p[1].toFixed(3)}&longitude=${p[0].toFixed(3)}&current=temperature_2m,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,weather_code,wind_speed_10m&forecast_days=1&timezone=auto`,
    { ttl: 900, timeout: 8000 },
  );
  const code = data.current.weather_code;
  const currentHour = data.hourly.time.findIndex((time) => time.slice(0, 13) === data.current.time.slice(0, 13));
  const precipitation = Math.round(data.hourly.precipitation_probability[Math.max(0, currentHour)] ?? 0);
  const wind = Math.round(data.current.wind_speed_10m);
  const guidance = drivingAdvice(code, precipitation, wind);
  const hours = data.hourly.time
    .map((time, i) => ({ time, i }))
    .filter((item) => item.time >= data.current.time.slice(0, 13))
    .slice(0, 8)
    .map(({ time, i }) => ({
      time: time.slice(11, 16),
      temperature: Math.round(data.hourly.temperature_2m[i]),
      precipitation: Math.round(data.hourly.precipitation_probability[i] ?? 0),
      code: data.hourly.weather_code[i],
      wind: Math.round(data.hourly.wind_speed_10m[i]),
    }));
  return {
    temperature: Math.round(data.current.temperature_2m),
    label: WMO.find(([codes]) => codes.includes(code))?.[1] ?? "condição não informada",
    wet: code >= 51,
    wind,
    precipitation,
    ...guidance,
    hours,
  };
}
