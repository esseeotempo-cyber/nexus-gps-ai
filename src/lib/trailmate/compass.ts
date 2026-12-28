/**
 * Browser compass adapter for Android/iOS devices exposing DeviceOrientation.
 * Hardware sensor support and permission are platform-dependent.
 * GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
export type CompassReading = { headingDegrees: number; accuracyDegrees: number | null; source: "webkit-compass" | "device-orientation" };
export function normalizeHeading(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}
export function compassReading(event: DeviceOrientationEvent): CompassReading | null {
  const extended = event as DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number };
  if (Number.isFinite(extended.webkitCompassHeading)) {
    return { headingDegrees: normalizeHeading(extended.webkitCompassHeading as number),
      accuracyDegrees: Number.isFinite(extended.webkitCompassAccuracy) ? extended.webkitCompassAccuracy as number : null,
      source: "webkit-compass" };
  }
  if (event.alpha === null || !Number.isFinite(event.alpha)) return null;
  const screenAngle = typeof screen !== "undefined" && screen.orientation ? screen.orientation.angle : 0;
  return { headingDegrees: normalizeHeading(360 - event.alpha + screenAngle), accuracyDegrees: null, source: "device-orientation" };
}
export async function requestCompassPermission(): Promise<"granted" | "not-required" | "denied"> {
  if (typeof DeviceOrientationEvent === "undefined") return "denied";
  const permissionApi = DeviceOrientationEvent as typeof DeviceOrientationEvent & { requestPermission?: () => Promise<"granted" | "denied"> };
  if (typeof permissionApi.requestPermission !== "function") return "not-required";
  try {
    const result = await permissionApi.requestPermission();
    return result === "granted" ? "granted" : "denied";
  } catch {
    return "denied";
  }
}
