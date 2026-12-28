/**
 * GPX route matching and off-track recovery helpers.
 * Feature concept adapted from IceNav V3 navigation logic; independent implementation.
 * GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
import { distanceMeters } from "./geo";
import type { TrailPoint } from "./types";
export type TrackMatch = { segmentIndex: number; progressM: number; crossTrackM: number; snapped: TrailPoint };
export function matchPositionToTrack(position: Pick<TrailPoint, "lat" | "lon">, track: TrailPoint[], fromProgressM = 0, searchAheadM = 5000): TrackMatch | null {
  const valid = (point: Pick<TrailPoint, "lat" | "lon">) => Number.isFinite(point.lat) && point.lat >= -90 && point.lat <= 90
    && Number.isFinite(point.lon) && point.lon >= -180 && point.lon <= 180;
  if (!valid(position) || track.length < 2 || !Number.isFinite(fromProgressM) || !Number.isFinite(searchAheadM)
    || searchAheadM < 0 || track.some((point) => !valid(point))) return null;
  const cumulative = [0];
  for (let i = 1; i < track.length; i++) cumulative[i] = cumulative[i - 1] + distanceMeters(track[i - 1], track[i]);
  let best: TrackMatch | null = null;
  for (let i = 0; i < track.length - 1; i++) {
    const segmentStart = cumulative[i], segmentEnd = cumulative[i + 1];
    if (segmentEnd < fromProgressM - 100 || segmentStart > fromProgressM + searchAheadM) continue;
    const a = track[i], b = track[i + 1], latScale = 111_320;
    const cosLat = Math.cos(position.lat * Math.PI / 180);
    const ax = (a.lon - position.lon) * latScale * cosLat, ay = (a.lat - position.lat) * latScale;
    const bx = (b.lon - position.lon) * latScale * cosLat, by = (b.lat - position.lat) * latScale;
    const dx = bx - ax, dy = by - ay, lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
    const snapped = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    const crossTrackM = Math.hypot(ax + t * dx, ay + t * dy);
    const progressM = segmentStart + (segmentEnd - segmentStart) * t;
    if (!best || crossTrackM < best.crossTrackM) best = { segmentIndex: i, progressM, crossTrackM, snapped };
  }
  return best;
}
export function isOffTrack(match: TrackMatch | null, thresholdM = 50): boolean {
  return !match || !Number.isFinite(match.crossTrackM) || match.crossTrackM > thresholdM;
}
export function findRejoinPoint(position: Pick<TrailPoint, "lat" | "lon">, track: TrailPoint[], currentProgressM: number, maxRejoinDistanceM = 5_000): TrackMatch | null {
  const match = matchPositionToTrack(position, track, currentProgressM, 15_000);
  return match && match.crossTrackM <= maxRejoinDistanceM ? match : null;
}
