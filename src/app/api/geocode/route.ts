import { handle, HttpError, rateLimit } from "@/lib/server/http";
import { geocode } from "@/lib/server/places";

export const GET = handle(async (req: Request) => {
  rateLimit(req, "geocode", 120);
  const q = new URL(req.url).searchParams;
  const text = (q.get("q") ?? "").trim().slice(0, 200);
  if (text.length < 2) throw new HttpError(400, "Digite ao menos 2 letras.");
  const lat = Number(q.get("lat") ?? NaN);
  const lng = Number(q.get("lng") ?? NaN);
  return Response.json(await geocode(text, Number.isFinite(lat) && Number.isFinite(lng) ? [lng, lat] : undefined));
});
