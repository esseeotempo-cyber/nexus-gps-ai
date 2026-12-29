/** Pure gate for continuous radar alerts in GPS and simulated navigation. */
export type RadarAlertNavigationState = {
  mode: "gps" | "simulation";
  status: "waiting" | "active" | "arrived";
  gpsStale: boolean;
};

/**
 * Simulation positions are generated locally and must not be blocked by GPS staleness.
 * Real GPS navigation remains protected against stale fixes.
 */
export function shouldMonitorRadarAlerts(nav: RadarAlertNavigationState | null | undefined): boolean {
  if (!nav || nav.status !== "active") return false;
  if (nav.mode === "simulation") return true;
  return nav.mode === "gps" && !nav.gpsStale;
}

export type RadarAlertEvent = { message: string; priority: "info" | "guide" };
export type RadarAlertRadar = { id: string; at: number; maxspeed?: string | number | null };
export type RadarAlertProgress = RadarAlertNavigationState & { at: number; speedKmh: number };

/** Calcula avisos de aproximação e excesso sem depender de APIs do navegador. */
export function collectRadarAlertEvents(nav: RadarAlertProgress | null | undefined, radars: readonly RadarAlertRadar[], seen: Set<string>): RadarAlertEvent[] {
  if (!nav || !shouldMonitorRadarAlerts(nav)) return [];
  const events: RadarAlertEvent[] = [];
  for (const radar of radars) {
    const distance = radar.at - nav.at;
    if (distance < 0 || distance > 1000) continue;
    for (const threshold of [1000, 500, 200]) {
      const key = `${radar.id}:${threshold}`;
      if (distance <= threshold && !seen.has(key)) {
        seen.add(key);
        events.push({ message: threshold === 1000 ? "Radar a um quilômetro." : threshold === 500 ? "Radar a quinhentos metros." : "Radar a duzentos metros.", priority: "info" });
        break;
      }
    }
    const limit = radar.maxspeed == null ? NaN : Number.parseInt(String(radar.maxspeed), 10);
    const overspeedKey = `${radar.id}:overspeed`;
    if (Number.isFinite(limit) && limit > 0 && distance <= 300 && nav.speedKmh > limit + 3 && !seen.has(overspeedKey)) {
      seen.add(overspeedKey);
      events.push({ message: `Atenção. Você está acima do limite de ${limit} quilômetros por hora. Reduza a velocidade.`, priority: "guide" });
    }
  }
  return events;
}
