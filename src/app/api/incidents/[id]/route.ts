import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { incidents } from "@/db/schema";
import { incidentSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, readBody, uuidSchema } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };
const MISSING = "Alerta não encontrado.";

async function owned(ctx: Ctx) {
  const user = await requireUser();
  const id = uuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new HttpError(404, MISSING);
  return and(eq(incidents.id, id.data), eq(incidents.userId, user.id));
}

export const PUT = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const where = await owned(ctx);
  const { hours, ...body } = await readBody(req, incidentSchema);
  const [row] = await db
    .update(incidents)
    .set({ ...body, expiresAt: new Date(Date.now() + hours * 36e5), updatedAt: new Date() })
    .where(where)
    .returning();
  if (!row) throw new HttpError(404, MISSING);
  return Response.json(row);
});

export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  assertSameApp(req);
  const [row] = await db.delete(incidents).where(await owned(ctx)).returning({ id: incidents.id });
  if (!row) throw new HttpError(404, MISSING);
  return Response.json({ ok: true });
});
