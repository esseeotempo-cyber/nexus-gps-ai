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
