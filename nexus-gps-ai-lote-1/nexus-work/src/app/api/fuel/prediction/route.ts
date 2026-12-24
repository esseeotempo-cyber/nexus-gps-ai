import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { refuelingRecords, vehicles } from "@/db/schema";
import { fuelPredictionSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { calculateObservedConsumption, predictFuel } from "@/lib/server/fuel";
import { assertSameApp, handle, HttpError, readBody } from "@/lib/server/http";

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  const body = await readBody(req, fuelPredictionSchema);
  const [vehicle] = await db
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.id, body.vehicleId), eq(vehicles.userId, user.id)));
  if (!vehicle) throw new HttpError(404, "Veículo não encontrado.");

  const records = await db
    .select({
      odometerKm: refuelingRecords.odometerKm,
      liters: refuelingRecords.liters,
      fullTank: refuelingRecords.fullTank,
      refueledAt: refuelingRecords.refueledAt,
      totalPrice: refuelingRecords.totalPrice,
      pricePerLiter: refuelingRecords.pricePerLiter,
    })
    .from(refuelingRecords)
    .where(and(eq(refuelingRecords.vehicleId, vehicle.id), eq(refuelingRecords.userId, user.id)))
    .orderBy(desc(refuelingRecords.refueledAt));

  const observed = calculateObservedConsumption(records);
  const consumption =
    body.estimatedConsumptionKmL ??
    observed.averageKmPerLiter ??
    vehicle.declaredRoadKmL ??
    vehicle.declaredCityKmL;
  const prediction = predictFuel({
    distanceKm: body.destinationDistanceKm,
    consumptionKmL: consumption,
    availableLiters: body.estimatedFuelLiters,
    reserveLiters: body.reserveLiters,
  });

  const limitations: string[] = [];
  if (body.estimatedFuelLiters === null) {
    limitations.push("O nível atual de combustível não foi informado; a autonomia restante não pode ser determinada.");
  } else if (body.estimatedFuelLiters > vehicle.tankCapacity) {
    limitations.push("O volume informado supera a capacidade declarada do tanque deste veículo.");
  }

  return Response.json({
    vehicle: { id: vehicle.id, brand: vehicle.brand, model: vehicle.model, tankCapacity: vehicle.tankCapacity },
    prediction,
    consumption: {
      kmPerLiter: consumption,
      source: body.estimatedConsumptionKmL
        ? "user_estimate"
        : observed.averageKmPerLiter
          ? "observed_history"
          : vehicle.declaredRoadKmL
            ? "manufacturer_road"
            : vehicle.declaredCityKmL
              ? "manufacturer_city"
              : "unavailable",
      sampleCount: observed.sampleCount,
      latestKmPerLiter: observed.latestKmPerLiter,
      averageCostPerKm: observed.averageCostPerKm,
      totalDistanceKm: observed.totalDistanceKm,
      totalLiters: observed.totalLiters,
    },
    limitations,
  });
});
