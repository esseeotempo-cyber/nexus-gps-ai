import { randomBytes } from "node:crypto";
import { db } from "@/db";
import { shares } from "@/db/schema";
import { shareSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, rateLimit, readBody } from "@/lib/server/http";

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  rateLimit(req, "share", 20, 600);
  const user = await requireUser();
  const { remainingS, ...body } = await readBody(req, shareSchema);
  const token = randomBytes(18).toString("base64url");
  const eta = new Date(Date.now() + remainingS * 1000);
  await db.insert(shares).values({
    ...body,
    token,
    userId: user.id,
    eta,
    // O link morre sozinho três horas depois da chegada prevista.
    expiresAt: new Date(eta.getTime() + 3 * 36e5),
  });
  return Response.json({ token }, { status: 201 });
});
