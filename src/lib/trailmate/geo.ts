/**
 * Independent geographic and elevation utilities inspired by IceNav V3 features.
 * GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
import type { ClimbSegment, TrailPoint, TrailStats } from "./types";
const EARTH_RADIUS_M = 6_371_008.8;

export function distanceMeters(a: Pick<TrailPoint, "lat" | "lon">, b: Pick<TrailPoint, "lat" | "lon">): number {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const lat1 = a.lat * rad, lat2 = b.lat * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}
function validPoint(p: TrailPoint): boolean {
  return Number.isFinite(p.lat) && p.lat >= -90 && p.lat <= 90 && Number.isFinite(p.lon) && p.lon >= -180 && p.lon <= 180;
}
export function calculateTrailStats(points: TrailPoint[]): TrailStats {
  let distanceM = 0, elevationGainM = 0, elevationLossM = 0;
  let minElevationM = Infinity, maxElevationM = -Infinity, firstTime = Infinity, lastTime = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!validPoint(p)) continue;
    if (i && validPoint(points[i - 1])) distanceM += distanceMeters(points[i - 1], p);
    if (Number.isFinite(p.elevationM)) {
      const e = p.elevationM as number;
      minElevationM = Math.min(minElevationM, e); maxElevationM = Math.max(maxElevationM, e);
      if (i && Number.isFinite(points[i - 1].elevationM)) {
        const delta = e - (points[i - 1].elevationM as number);
        if (delta > 0) elevationGainM += delta; else elevationLossM -= delta;
      }
    }
    if (p.time) {
      const t = Date.parse(p.time);
      if (Number.isFinite(t)) { firstTime = Math.min(firstTime, t); lastTime = Math.max(lastTime, t); }
    }
  }
  const durationS = Number.isFinite(firstTime) && Number.isFinite(lastTime) ? Math.max(0, (lastTime - firstTime) / 1000) : 0;
  return { distanceM, durationS, averageSpeedKmh: durationS ? distanceM / durationS * 3.6 : 0,
    elevationGainM, elevationLossM, minElevationM: Number.isFinite(minElevationM) ? minElevationM : null,
    maxElevationM: Number.isFinite(maxElevationM) ? maxElevationM : null };
}
/** Sustained climb detection; defaults: 500 m minimum and 3% average grade. */
export function analyzeClimbs(points: TrailPoint[], options: { minDistanceM?: number; minGradePct?: number; windowM?: number } = {}): ClimbSegment[] {
  const minDistanceM = options.minDistanceM ?? 500, minGradePct = options.minGradePct ?? 3, windowM = options.windowM ?? 100;
  if (points.length < 2 || minDistanceM <= 0 || windowM <= 0) return [];
  const cumulative = new Array<number>(points.length).fill(0);
  for (let i = 1; i < points.length; i++) cumulative[i] = cumulative[i - 1] + distanceMeters(points[i - 1], points[i]);
  const result: ClimbSegment[] = [];
  let start = 0, active = false, lastQualified = -1;
  for (let end = 1; end < points.length; end++) {
    if (!Number.isFinite(points[end].elevationM) || !Number.isFinite(points[start].elevationM)) {
      pushClimb(result, points, cumulative, start, lastQualified, minDistanceM, minGradePct);
      start = end; active = false; lastQualified = -1; continue;
    }
    const distance = cumulative[end] - cumulative[start];
    if (distance < windowM) continue;
    const gain = (points[end].elevationM as number) - (points[start].elevationM as number);
    if (gain / distance * 100 >= minGradePct) { active = true; lastQualified = end; }
    else if (active && distance >= minDistanceM) {
      pushClimb(result, points, cumulative, start, lastQualified, minDistanceM, minGradePct);
      start = Math.max(lastQualified, end - 1); active = false; lastQualified = -1;
    }
  }
  if (active) pushClimb(result, points, cumulative, start, lastQualified, minDistanceM, minGradePct);
  return result;
}
function pushClimb(out: ClimbSegment[], points: TrailPoint[], cumulative: number[], start: number, end: number, minDistance: number, minGrade: number) {
  if (end <= start) return;
  const distanceM = cumulative[end] - cumulative[start];
  const elevationGainM = (points[end].elevationM as number) - (points[start].elevationM as number);
  const averageGradePct = distanceM > 0 ? elevationGainM / distanceM * 100 : 0;
  if (distanceM >= minDistance && averageGradePct >= minGrade) out.push({ startIndex: start, endIndex: end, distanceM, elevationGainM, averageGradePct });
}
