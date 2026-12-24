import { handle, rateLimit } from "@/lib/server/http";
import { weatherAt } from "@/lib/server/places";
import { pointFrom } from "@/lib/server/query";

export const GET = handle(async (req: Request) => {
  rateLimit(req, "weather", 30);
  return Response.json(await weatherAt(pointFrom(req).point));
});
