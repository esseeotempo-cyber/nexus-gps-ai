import { z } from "zod";
import { handle, latSchema, lngSchema, rateLimit, readBody } from "@/lib/server/http";
import { computeRoutes } from "@/lib/server/routing";

const schema = z.object({
  points: z.array(z.tuple([lngSchema, latSchema])).min(2).max(8, "Use no máximo 6 paradas."),
  avoidTolls: z.boolean().default(false),
  avoidHighways: z.boolean().default(false),
  avoidUnpaved: z.boolean().default(true),
  profile: z.enum(["equilibrada", "rapida", "segura", "economica"]).default("equilibrada"),
});

export const POST = handle(async (req: Request) => {
  rateLimit(req, "routes", 30);
  return Response.json(await computeRoutes(await readBody(req, schema)));
});
