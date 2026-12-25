import { z } from "zod";
import { decodePolyline } from "@/lib/geo";
import { handle, latSchema, lngSchema, rateLimit, readBody } from "@/lib/server/http";
import { findPois } from "@/lib/server/places";

const schema = z.object({
  category: z.enum(["fuel", "restaurant", "cafe", "hotel", "pharmacy", "hospital", "parking", "charging", "repair", "supermarket", "convenience", "bakery", "shopping", "bank", "atm", "car_wash", "toilets"]),
  at: z.tuple([lngSchema, latSchema]),
  ahead: z.string().max(200000).optional(),
});

export const POST = handle(async (req: Request) => {
  rateLimit(req, "pois", 30);
  const body = await readBody(req, schema);
  return Response.json(await findPois(body.category, body.at, body.ahead ? decodePolyline(body.ahead) : undefined));
});
