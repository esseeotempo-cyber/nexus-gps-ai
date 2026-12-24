import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { trips } from "@/db/schema";
import { tripSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, readBody, uuidSchema } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

async function owned(ctx: Ctx) {
  const user = await requireUser();
  const id = uuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new HttpError(404, "Viagem não encontrada.");
  return and(eq(trips.id, id.data), eq(trips.userId, user.id));
}

export const PUT = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const where = await owned(ctx);
  const body = await readBody(req, tripSchema);
  const [row] = await db.update(trips).set({ ...body, departAt: body.departAt ? new Date(body.departAt) : null, updatedAt: new Date() }).where(where).returning();
  if (!row) throw new HttpError(404, "Viagem não encontrada.");
  return Response.json(row);
});

export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const [row] = await db.delete(trips).where(await owned(ctx)).returning({ id: trips.id });
  if (!row) throw new HttpError(404, "Viagem não encontrada.");
  return Response.json({ ok: true });
});
