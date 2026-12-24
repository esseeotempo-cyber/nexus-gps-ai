import type { LngLat } from "@/lib/types";
import { HttpError } from "./http";

/** Lê lat/lng da query string com validação. */
export function pointFrom(req: Request): { point: LngLat; params: URLSearchParams } {
  const params = new URL(req.url).searchParams;
  const lat = Number(params.get("lat") || NaN);
  const lng = Number(params.get("lng") || NaN);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw new HttpError(400, "Informe lat e lng válidos.");
  return { point: [lng, lat], params };
}
