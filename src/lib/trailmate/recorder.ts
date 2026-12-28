/**
 * In-memory GPX recorder; persistence and UI are supplied by the caller.
 * Feature concept adapted from IceNav V3 logger; implementation is independent.
 * GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
import { calculateTrailStats, distanceMeters } from "./geo";
import { createGpx } from "./gpx";
import type { TrailPoint, TrailStats } from "./types";
import { AdaptiveLoggerPolicy, type LoggerDecision, type LoggerProfileName } from "./loggerProfiles";
export class TrailRecorder {
  private points: TrailPoint[] = [];
  private readonly adaptivePolicy: AdaptiveLoggerPolicy;
  constructor(profile: LoggerProfileName = "walk") { this.adaptivePolicy = new AdaptiveLoggerPolicy(profile); }
  private startedAt: number | null = null;
  private stoppedAt: number | null = null;
  get isRecording(): boolean { return this.startedAt !== null && this.stoppedAt === null; }
  start(at = Date.now()): void { this.points = []; this.startedAt = at; this.stoppedAt = null; this.adaptivePolicy.reset(); }
  addFix(point: TrailPoint, minimumSpacingM = 3): boolean {
    if (!this.isRecording || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)
      || point.lat < -90 || point.lat > 90 || point.lon < -180 || point.lon > 180) return false;
    const previous = this.points[this.points.length - 1];
    if (previous && distanceMeters(previous, point) < minimumSpacingM) return false;
    this.points.push({ ...point, time: point.time ?? new Date().toISOString() });
    return true;
  }
  addAdaptiveFix(point: TrailPoint, speedKmh: number, timestampMs = Date.now()): LoggerDecision {
    const decision = this.adaptivePolicy.evaluate({ ...point, speedKmh, timestampMs }, distanceMeters);
    if (decision.shouldRecord) this.addFix({ ...point, time: point.time ?? new Date(timestampMs).toISOString() }, 0);
    return decision;
  }
  stop(at = Date.now()): void { if (this.startedAt !== null) this.stoppedAt = Math.max(at, this.startedAt); }
  getTrack(): TrailPoint[] { return this.points.map((p) => ({ ...p })); }
  getStats(): TrailStats { return calculateTrailStats(this.points); }
  toGpx(name: string): string {
    if (this.points.length < 2) throw new Error("Registre pelo menos dois pontos antes de exportar a trilha.");
    return createGpx(name, this.points);
  }
  clear(): void { this.points = []; this.startedAt = null; this.stoppedAt = null; this.adaptivePolicy.reset(); }
}
