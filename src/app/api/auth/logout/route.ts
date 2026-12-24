import { destroySession } from "@/lib/server/auth";
import { assertSameApp, handle } from "@/lib/server/http";

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  await destroySession();
  return Response.json({ ok: true });
});
