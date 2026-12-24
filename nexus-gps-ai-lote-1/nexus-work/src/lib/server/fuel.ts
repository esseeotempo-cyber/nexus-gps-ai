export type FuelRecord = {
  odometerKm: number;
  liters: number;
  fullTank: boolean;
  refueledAt: Date;
  totalPrice?: number | null;
  pricePerLiter?: number | null;
};

/** Calcula médias somente entre dois registros de tanque cheio; abastecimentos intermediários entram no volume consumido. */
export function calculateObservedConsumption(records: FuelRecord[]) {
  const ordered = [...records].sort(
    (a, b) => a.refueledAt.getTime() - b.refueledAt.getTime() || a.odometerKm - b.odometerKm,
  );
  const intervals: {
    from: Date;
    to: Date;
    distanceKm: number;
    liters: number;
    kmPerLiter: number;
    cost: number | null;
  }[] = [];

  let previousFull: FuelRecord | null = null;
  let litersSinceFull = 0;
  let costSinceFull = 0;
  let hasCompleteCost = true;

  for (const record of ordered) {
    const recCost =
      record.totalPrice ?? (record.pricePerLiter != null ? record.pricePerLiter * record.liters : null);

    litersSinceFull += record.liters;
    if (recCost === null) hasCompleteCost = false;
    else costSinceFull += recCost;

    if (record.fullTank) {
      if (previousFull) {
        const distanceKm = record.odometerKm - previousFull.odometerKm;
        if (distanceKm > 0 && litersSinceFull > 0) {
          intervals.push({
            from: previousFull.refueledAt,
            to: record.refueledAt,
            distanceKm,
            liters: litersSinceFull,
            kmPerLiter: distanceKm / litersSinceFull,
            cost: hasCompleteCost ? costSinceFull : null,
          });
        }
      }
      previousFull = record;
      litersSinceFull = 0;
      costSinceFull = 0;
      hasCompleteCost = true;
    }
  }

  const totalDistanceKm = intervals.reduce((sum, item) => sum + item.distanceKm, 0);
  const totalLiters = intervals.reduce((sum, item) => sum + item.liters, 0);
  const pricedIntervals = intervals.filter((i): i is typeof i & { cost: number } => i.cost !== null);
  const pricedDistanceKm = pricedIntervals.reduce((sum, i) => sum + i.distanceKm, 0);
  const pricedCost = pricedIntervals.reduce((sum, i) => sum + i.cost, 0);

  return {
    intervals,
    averageKmPerLiter: totalLiters > 0 ? totalDistanceKm / totalLiters : null,
    latestKmPerLiter: intervals.length ? intervals[intervals.length - 1].kmPerLiter : null,
    averageCostPerKm: pricedDistanceKm > 0 ? pricedCost / pricedDistanceKm : null,
    sampleCount: intervals.length,
    totalDistanceKm,
    totalLiters,
  };
}

export function predictFuel(input: {
  distanceKm: number;
  consumptionKmL: number | null;
  availableLiters: number | null;
  reserveLiters: number;
}) {
  if (!input.consumptionKmL || !Number.isFinite(input.consumptionKmL) || input.consumptionKmL <= 0) {
    return {
      status: "insufficient_data" as const,
      litersNeeded: null,
      estimatedRangeKm: null,
      marginLiters: null,
    };
  }
  const distanceKm = Math.max(0, input.distanceKm);
  const reserveLiters = Math.max(0, input.reserveLiters);
  const available =
    input.availableLiters !== null && Number.isFinite(input.availableLiters) ? input.availableLiters : null;

  const litersNeeded = distanceKm / input.consumptionKmL;
  const estimatedRangeKm = available === null ? null : available * input.consumptionKmL;
  const marginLiters = available === null ? null : available - litersNeeded - reserveLiters;

  return {
    status:
      marginLiters === null
        ? ("unknown_fuel_level" as const)
        : marginLiters < 0
          ? ("refuel_recommended" as const)
          : ("likely_sufficient" as const),
    litersNeeded,
    estimatedRangeKm,
    marginLiters,
  };
}
