import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { shares, users } from "@/db/schema";
import { shareUpdateSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, rateLimit, readBody } from "@/lib/server/http";

type Ctx = { params: Promise<{ token: string }> };
const GONE = "Este compartilhamento terminou ou não existe.";

export const GET = handle(async (req: Request, ctx: Ctx) => {
  rateLimit(req, "share-read", 60);
  const { token } = await ctx.params;
  const [row] = await db
    .select({
      driver: users.name,
      destName: shares.destName,
      destLat: shares.destLat,
      destLng: shares.destLng,
      lat: shares.lat,
      lng: shares.lng,
      remainingM: shares.remainingM,
      eta: shares.eta,
      simulated: shares.simulated,
      arrived: shares.arrived,
      updatedAt: shares.updatedAt,
    })
    .from(shares)
    .innerJoin(users, eq(users.id, shares.userId))
    .where(and(eq(shares.token, token), gt(shares.expiresAt, new Date())));
  if (!row) throw new HttpError(404, GONE);
  return Response.json({ ...row, driver: row.driver.split(" ")[0] });
});

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const user = await requireUser();
  const { remainingS, ...body } = await readBody(req, shareUpdateSchema);
  const [row] = await db
    .update(shares)
    .set({ ...body, eta: new Date(Date.now() + remainingS * 1000), updatedAt: new Date() })
    .where(and(eq(shares.token, (await ctx.params).token), eq(shares.userId, user.id), gt(shares.expiresAt, new Date())))
    .returning({ id: shares.id });
  if (!row) throw new HttpError(404, GONE);
  return Response.json({ ok: true });
});

export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const user = await requireUser();
  await db.delete(shares).where(and(eq(shares.token, (await ctx.params).token), eq(shares.userId, user.id)));
  return Response.json({ ok: true });
});
