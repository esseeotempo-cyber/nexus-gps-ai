/**
 * Browser-storage waypoint adapter; UI and map integration are supplied by the caller.
 * Feature concept adapted from IceNav V3; implementation is independent.
 * GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
import type { TrailWaypoint } from "./types";
const STORAGE_KEY = "nexus-trailmate-waypoints-v1";
export function readWaypoints(storage: Pick<Storage, "getItem">): TrailWaypoint[] {
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return [];
  try { const parsed: unknown = JSON.parse(raw); return Array.isArray(parsed) ? parsed.filter(isWaypoint) : []; }
  catch { return []; }
}
export function saveWaypoint(storage: Pick<Storage, "getItem" | "setItem">, input: Omit<TrailWaypoint, "id" | "createdAt">): TrailWaypoint {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `wpt-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const waypoint: TrailWaypoint = { ...input, id, createdAt: new Date().toISOString() };
  storage.setItem(STORAGE_KEY, JSON.stringify([...readWaypoints(storage), waypoint]));
  return waypoint;
}
export function deleteWaypoint(storage: Pick<Storage, "getItem" | "setItem">, id: string): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(readWaypoints(storage).filter((p) => p.id !== id)));
}
function isWaypoint(value: unknown): value is TrailWaypoint {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<TrailWaypoint>;
  return typeof p.id === "string" && typeof p.name === "string" && typeof p.lat === "number"
    && p.lat >= -90 && p.lat <= 90 && typeof p.lon === "number" && p.lon >= -180 && p.lon <= 180
    && typeof p.createdAt === "string";
}
