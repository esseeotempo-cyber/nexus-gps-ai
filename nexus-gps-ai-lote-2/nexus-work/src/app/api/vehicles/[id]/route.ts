import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { vehicles } from "@/db/schema";
import { vehiclePatchSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, readBody, uuidSchema } from "@/lib/server/http";

export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) throw new HttpError(400, "Veículo inválido.");
  const [vehicle] = await db.select().from(vehicles).where(and(eq(vehicles.id, id), eq(vehicles.userId, user.id)));
  if (!vehicle) throw new HttpError(404, "Veículo não encontrado.");
  return Response.json(vehicle);
});

export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameApp(req);
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) throw new HttpError(400, "Veículo inválido.");
  const body = await readBody(req, vehiclePatchSchema);
  const [vehicle] = await db
    .update(vehicles)
    .set({ ...body, updatedAt: new Date() })
    .where(and(eq(vehicles.id, id), eq(vehicles.userId, user.id)))
    .returning();
  if (!vehicle) throw new HttpError(404, "Veículo não encontrado.");
  return Response.json(vehicle);
});

export const DELETE = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameApp(req);
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) throw new HttpError(400, "Veículo inválido.");
  const [vehicle] = await db
    .delete(vehicles)
    .where(and(eq(vehicles.id, id), eq(vehicles.userId, user.id)))
    .returning({ id: vehicles.id });
  if (!vehicle) throw new HttpError(404, "Veículo não encontrado.");
  return Response.json({ ok: true });
});
