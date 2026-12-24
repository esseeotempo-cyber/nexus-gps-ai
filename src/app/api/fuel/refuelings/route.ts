import { and, asc, desc, eq, gt, lt } from "drizzle-orm";
import { db } from "@/db";
import { refuelingRecords, vehicles } from "@/db/schema";
import { refuelingSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, readBody, uuidSchema } from "@/lib/server/http";

export const GET = handle(async (req: Request) => {
  const user = await requireUser();
  const vehicleId = new URL(req.url).searchParams.get("vehicleId");
  if (!vehicleId || !uuidSchema.safeParse(vehicleId).success) {
    throw new HttpError(400, "Informe um vehicleId válido.");
  }
  const [vehicle] = await db
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(and(eq(vehicles.id, vehicleId), eq(vehicles.userId, user.id)));
  if (!vehicle) throw new HttpError(404, "Veículo não encontrado.");

  return Response.json(
    await db
      .select()
      .from(refuelingRecords)
      .where(and(eq(refuelingRecords.vehicleId, vehicleId), eq(refuelingRecords.userId, user.id)))
      .orderBy(desc(refuelingRecords.refueledAt), desc(refuelingRecords.odometerKm)),
  );
});

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  const body = await readBody(req, refuelingSchema);
  const [vehicle] = await db
    .select({ id: vehicles.id, tankCapacity: vehicles.tankCapacity })
    .from(vehicles)
    .where(and(eq(vehicles.id, body.vehicleId), eq(vehicles.userId, user.id)));
  if (!vehicle) throw new HttpError(404, "Veículo não encontrado.");
  if (body.liters > vehicle.tankCapacity * 1.2) {
    throw new HttpError(400, "A quantidade informada excede o limite plausível do tanque.");
  }

  const refueledAt = new Date(body.refueledAt);
  const [prev] = await db
    .select({ odometerKm: refuelingRecords.odometerKm })
    .from(refuelingRecords)
    .where(
      and(
        eq(refuelingRecords.vehicleId, body.vehicleId),
        eq(refuelingRecords.userId, user.id),
        lt(refuelingRecords.refueledAt, refueledAt),
      ),
    )
    .orderBy(desc(refuelingRecords.refueledAt), desc(refuelingRecords.odometerKm))
    .limit(1);
  if (prev && body.odometerKm < prev.odometerKm) {
    throw new HttpError(400, "A quilometragem não pode ser inferior ao registro anterior.");
  }

  const [next] = await db
    .select({ odometerKm: refuelingRecords.odometerKm })
    .from(refuelingRecords)
    .where(
      and(
        eq(refuelingRecords.vehicleId, body.vehicleId),
        eq(refuelingRecords.userId, user.id),
        gt(refuelingRecords.refueledAt, refueledAt),
      ),
    )
    .orderBy(asc(refuelingRecords.refueledAt), asc(refuelingRecords.odometerKm))
    .limit(1);
  if (next && body.odometerKm > next.odometerKm) {
    throw new HttpError(400, "A quilometragem não pode ser superior ao registro posterior.");
  }

  const totalPrice =
    body.totalPrice ?? (body.pricePerLiter != null ? Number((body.pricePerLiter * body.liters).toFixed(2)) : null);
  const pricePerLiter =
    body.pricePerLiter ?? (totalPrice != null ? Number((totalPrice / body.liters).toFixed(3)) : null);

  const [record] = await db
    .insert(refuelingRecords)
    .values({ ...body, refueledAt, totalPrice, pricePerLiter, userId: user.id })
    .returning();
  return Response.json(record, { status: 201 });
});
