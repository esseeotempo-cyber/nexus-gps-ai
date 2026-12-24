import { handle, rateLimit } from "@/lib/server/http";
import { reverse } from "@/lib/server/places";
import { pointFrom } from "@/lib/server/query";

export const GET = handle(async (req: Request) => {
  rateLimit(req, "reverse", 60);
  return Response.json(await reverse(pointFrom(req).point));
});
