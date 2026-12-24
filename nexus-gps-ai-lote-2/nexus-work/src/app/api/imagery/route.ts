import { handle, rateLimit } from "@/lib/server/http";
import { streetPhotos } from "@/lib/server/places";
import { pointFrom } from "@/lib/server/query";

export const GET = handle(async (req: Request) => {
  rateLimit(req, "imagery", 60);
  const { point, params } = pointFrom(req);
  const heading = params.get("heading");
  return Response.json(await streetPhotos(point, heading === null ? null : Number(heading)));
});
