import { z } from "zod";
import { handle, HttpError, rateLimit, readBody } from "@/lib/server/http";

const schema = z.object({
  query: z.string().trim().min(2, "Digite ao menos 2 caracteres.").max(180),
  location: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }).optional(),
});

type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  nationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  businessStatus?: string;
  regularOpeningHours?: { weekdayDescriptions?: string[] };
};

export const POST = handle(async (req: Request) => {
  rateLimit(req, "google-maps-search", 20, 60);
  const { query, location } = await readBody(req, schema);
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) throw new HttpError(503, "Pesquisa Google Maps ainda não configurada. Adicione GOOGLE_MAPS_API_KEY nas variáveis do servidor.");

  const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.nationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount,places.googleMapsUri,places.businessStatus,places.regularOpeningHours.weekdayDescriptions",
    },
    body: JSON.stringify({
      textQuery: query,
      languageCode: "pt-BR",
      regionCode: "BR",
      maxResultCount: 10,
      ...(location ? { locationBias: { circle: { center: { latitude: location.latitude, longitude: location.longitude }, radius: 25000 } } } : {}),
    }),
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Google Places API:", response.status, detail.slice(0, 500));
    if (response.status === 400 || response.status === 403) {
      throw new HttpError(502, "O Google recusou a pesquisa. Verifique se a Places API (New) está ativada e se a chave possui faturamento e permissões.");
    }
    throw new HttpError(502, "Não foi possível consultar o Google Maps neste momento.");
  }

  const data = await response.json() as { places?: GooglePlace[] };
  const places = (data.places ?? []).map((place) => ({
    id: place.id ?? "",
    name: place.displayName?.text ?? "Estabelecimento sem nome",
    address: place.formattedAddress ?? "",
    latitude: place.location?.latitude ?? null,
    longitude: place.location?.longitude ?? null,
    phone: place.nationalPhoneNumber ?? null,
    website: place.websiteUri ?? null,
    rating: place.rating ?? null,
    reviews: place.userRatingCount ?? null,
    mapsUrl: place.googleMapsUri ?? null,
    status: place.businessStatus ?? null,
    openingHours: place.regularOpeningHours?.weekdayDescriptions ?? [],
  }));
  return Response.json({ places });
});
