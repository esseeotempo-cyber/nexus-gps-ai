/**
 * NEXUS GPS AI — Trail Mate capability adaptation.
 * Feature concepts from IceNav V3 (Jordi Gauchía).
 * Upstream: https://github.com/jgauchia/IceNav-v3
 * License: GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 * Independent TypeScript implementation for the web/Android stack.
 */
export type TrailPoint = { lat: number; lon: number; elevationM?: number; time?: string };
export type TrailWaypoint = TrailPoint & { id: string; name: string; description?: string; category?: string; createdAt: string };
export type TrailStats = {
  distanceM: number; durationS: number; averageSpeedKmh: number;
  elevationGainM: number; elevationLossM: number;
  minElevationM: number | null; maxElevationM: number | null;
};
export type ClimbSegment = {
  startIndex: number; endIndex: number; distanceM: number;
  elevationGainM: number; averageGradePct: number;
};
