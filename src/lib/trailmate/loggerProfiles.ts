/**
 * Adaptive GPS logger profiles ported conceptually from IceNav V3 loggerConfig.
 * GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
export type LoggerProfileName = "walk" | "bike" | "car";
export type LoggerProfile = {
  pauseSpeedKmh: number;
  pauseDelayMs: number;
  minIntervalMs: number;
  maxIntervalMs: number;
  minDistanceM: number;
  referenceSpeedKmh: number;
};
export const LOGGER_PROFILES: Record<LoggerProfileName, LoggerProfile> = {
  walk: { pauseSpeedKmh: 0.5, pauseDelayMs: 5_000, minIntervalMs: 1_000, maxIntervalMs: 5_000, minDistanceM: 2, referenceSpeedKmh: 10 },
  bike: { pauseSpeedKmh: 2, pauseDelayMs: 10_000, minIntervalMs: 2_000, maxIntervalMs: 15_000, minDistanceM: 8, referenceSpeedKmh: 40 },
  car: { pauseSpeedKmh: 5, pauseDelayMs: 30_000, minIntervalMs: 5_000, maxIntervalMs: 30_000, minDistanceM: 25, referenceSpeedKmh: 130 },
};
export type LoggerDecision = { shouldRecord: boolean; paused: boolean; nextIntervalMs: number; reason: "record" | "too-soon" | "too-close" | "auto-pause" | "invalid-fix" };
export class AdaptiveLoggerPolicy {
  private belowPauseSince: number | null = null;
  private paused = false;
  private lastRecordedAt = 0;
  private lastPoint: { lat: number; lon: number } | null = null;
  constructor(readonly profile: LoggerProfileName = "walk") {}
  reset(): void { this.belowPauseSince = null; this.paused = false; this.lastRecordedAt = 0; this.lastPoint = null; }
  evaluate(fix: { lat: number; lon: number; speedKmh: number; timestampMs: number }, distanceMeters: (a: {lat:number;lon:number}, b: {lat:number;lon:number}) => number): LoggerDecision {
    const cfg = LOGGER_PROFILES[this.profile];
    if (![fix.lat, fix.lon, fix.speedKmh, fix.timestampMs].every(Number.isFinite) || Math.abs(fix.lat) > 90 || Math.abs(fix.lon) > 180 || fix.speedKmh < 0) {
      return { shouldRecord: false, paused: this.paused, nextIntervalMs: cfg.maxIntervalMs, reason: "invalid-fix" };
    }
    if (fix.speedKmh <= cfg.pauseSpeedKmh) {
      this.belowPauseSince ??= fix.timestampMs;
      if (fix.timestampMs - this.belowPauseSince >= cfg.pauseDelayMs) this.paused = true;
    } else {
      this.belowPauseSince = null;
      this.paused = false;
    }
    if (this.paused) return { shouldRecord: false, paused: true, nextIntervalMs: cfg.maxIntervalMs, reason: "auto-pause" };
    const speedRatio = Math.min(1, fix.speedKmh / cfg.referenceSpeedKmh);
    const nextIntervalMs = Math.round(cfg.maxIntervalMs - speedRatio * (cfg.maxIntervalMs - cfg.minIntervalMs));
    if (this.lastRecordedAt && fix.timestampMs - this.lastRecordedAt < nextIntervalMs) {
      return { shouldRecord: false, paused: false, nextIntervalMs, reason: "too-soon" };
    }
    if (this.lastPoint && distanceMeters(this.lastPoint, fix) < cfg.minDistanceM) {
      return { shouldRecord: false, paused: false, nextIntervalMs, reason: "too-close" };
    }
    this.lastRecordedAt = fix.timestampMs;
    this.lastPoint = { lat: fix.lat, lon: fix.lon };
    return { shouldRecord: true, paused: false, nextIntervalMs, reason: "record" };
  }
}
