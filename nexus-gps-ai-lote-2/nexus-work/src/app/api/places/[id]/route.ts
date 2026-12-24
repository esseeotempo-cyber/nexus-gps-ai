import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { places } from "@/db/schema";
import { placeSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, readBody, uuidSchema } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

async function owned(ctx: Ctx) {
  const user = await requireUser();
  const id = uuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new HttpError(404, "Lugar não encontrado.");
  return and(eq(places.id, id.data), eq(places.userId, user.id));
}

export const PUT = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const where = await owned(ctx);
  const body = await readBody(req, placeSchema);
  const [row] = await db.update(places).set({ ...body, updatedAt: new Date() }).where(where).returning();
  if (!row) throw new HttpError(404, "Lugar não encontrado.");
  return Response.json(row);
});

export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const [row] = await db.delete(places).where(await owned(ctx)).returning({ id: places.id });
  if (!row) throw new HttpError(404, "Lugar não encontrado.");
  return Response.json({ ok: true });
});
