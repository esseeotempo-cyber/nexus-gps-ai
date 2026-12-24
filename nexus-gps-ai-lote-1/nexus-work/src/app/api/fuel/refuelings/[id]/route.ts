import { and, asc, desc, eq, gt, lt, ne } from "drizzle-orm";
import { db } from "@/db";
import { refuelingRecords, vehicles } from "@/db/schema";
import { refuelingPatchSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, readBody, uuidSchema } from "@/lib/server/http";

export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) throw new HttpError(400, "Registro inválido.");
  const [record] = await db
    .select()
    .from(refuelingRecords)
    .where(and(eq(refuelingRecords.id, id), eq(refuelingRecords.userId, user.id)));
  if (!record) throw new HttpError(404, "Abastecimento não encontrado.");
  return Response.json(record);
});

export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameApp(req);
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) throw new HttpError(400, "Registro inválido.");
  const body = await readBody(req, refuelingPatchSchema);

  const [existing] = await db
    .select()
    .from(refuelingRecords)
    .where(and(eq(refuelingRecords.id, id), eq(refuelingRecords.userId, user.id)));
  if (!existing) throw new HttpError(404, "Abastecimento não encontrado.");

  const [vehicle] = await db
    .select({ tankCapacity: vehicles.tankCapacity })
    .from(vehicles)
    .where(and(eq(vehicles.id, existing.vehicleId), eq(vehicles.userId, user.id)));
  if (!vehicle) throw new HttpError(404, "Veículo não encontrado.");

  const refueledAt = body.refueledAt ? new Date(body.refueledAt) : existing.refueledAt;
  const odometerKm = body.odometerKm ?? existing.odometerKm;
  const liters = body.liters ?? existing.liters;
  if (liters > vehicle.tankCapacity * 1.2) {
    throw new HttpError(400, "A quantidade informada excede o limite plausível do tanque.");
  }

  const [prev] = await db
    .select({ odometerKm: refuelingRecords.odometerKm })
    .from(refuelingRecords)
    .where(
      and(
        eq(refuelingRecords.vehicleId, existing.vehicleId),
        eq(refuelingRecords.userId, user.id),
        ne(refuelingRecords.id, id),
        lt(refuelingRecords.refueledAt, refueledAt),
      ),
    )
    .orderBy(desc(refuelingRecords.refueledAt), desc(refuelingRecords.odometerKm))
    .limit(1);
  if (prev && odometerKm < prev.odometerKm) {
    throw new HttpError(400, "A quilometragem não pode ser inferior ao registro anterior.");
  }

  const [next] = await db
    .select({ odometerKm: refuelingRecords.odometerKm })
    .from(refuelingRecords)
    .where(
      and(
        eq(refuelingRecords.vehicleId, existing.vehicleId),
        eq(refuelingRecords.userId, user.id),
        ne(refuelingRecords.id, id),
        gt(refuelingRecords.refueledAt, refueledAt),
      ),
    )
    .orderBy(asc(refuelingRecords.refueledAt), asc(refuelingRecords.odometerKm))
    .limit(1);
  if (next && odometerKm > next.odometerKm) {
    throw new HttpError(400, "A quilometragem não pode ser superior ao registro posterior.");
  }

  let pricePerLiter = body.pricePerLiter !== undefined ? body.pricePerLiter : existing.pricePerLiter;
  let totalPrice = body.totalPrice !== undefined ? body.totalPrice : existing.totalPrice;
  if (body.totalPrice === undefined && body.pricePerLiter !== undefined && body.pricePerLiter !== null) {
    totalPrice = Number((body.pricePerLiter * liters).toFixed(2));
  } else if (body.pricePerLiter === undefined && body.totalPrice !== undefined && body.totalPrice !== null) {
    pricePerLiter = Number((body.totalPrice / liters).toFixed(3));
  }

  const [updated] = await db
    .update(refuelingRecords)
    .set({ ...body, refueledAt, pricePerLiter, totalPrice })
    .where(and(eq(refuelingRecords.id, id), eq(refuelingRecords.userId, user.id)))
    .returning();
  return Response.json(updated);
});

export const DELETE = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  assertSameApp(req);
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) throw new HttpError(400, "Registro inválido.");
  const [deleted] = await db
    .delete(refuelingRecords)
    .where(and(eq(refuelingRecords.id, id), eq(refuelingRecords.userId, user.id)))
    .returning({ id: refuelingRecords.id });
  if (!deleted) throw new HttpError(404, "Abastecimento não encontrado.");
  return Response.json({ ok: true });
});
