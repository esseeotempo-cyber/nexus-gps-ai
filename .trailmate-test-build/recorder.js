/**
 * In-memory GPX recorder; persistence and UI are supplied by the caller.
 * Feature concept adapted from IceNav V3 logger; implementation is independent.
 * GPL-3.0-or-later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
import { calculateTrailStats, distanceMeters } from "./geo";
import { createGpx } from "./gpx";
import { AdaptiveLoggerPolicy } from "./loggerProfiles";
export class TrailRecorder {
    points = [];
    adaptivePolicy;
    constructor(profile = "walk") { this.adaptivePolicy = new AdaptiveLoggerPolicy(profile); }
    startedAt = null;
    stoppedAt = null;
    get isRecording() { return this.startedAt !== null && this.stoppedAt === null; }
    start(at = Date.now()) { this.points = []; this.startedAt = at; this.stoppedAt = null; this.adaptivePolicy.reset(); }
    addFix(point, minimumSpacingM = 3) {
        if (!this.isRecording || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)
            || point.lat < -90 || point.lat > 90 || point.lon < -180 || point.lon > 180)
            return false;
        const previous = this.points[this.points.length - 1];
        if (previous && distanceMeters(previous, point) < minimumSpacingM)
            return false;
        this.points.push({ ...point, time: point.time ?? new Date().toISOString() });
        return true;
    }
    addAdaptiveFix(point, speedKmh, timestampMs = Date.now()) {
        const decision = this.adaptivePolicy.evaluate({ ...point, speedKmh, timestampMs }, distanceMeters);
        if (decision.shouldRecord)
            this.addFix({ ...point, time: point.time ?? new Date(timestampMs).toISOString() }, 0);
        return decision;
    }
    stop(at = Date.now()) { if (this.startedAt !== null)
        this.stoppedAt = Math.max(at, this.startedAt); }
    getTrack() { return this.points.map((p) => ({ ...p })); }
    getStats() { return calculateTrailStats(this.points); }
    toGpx(name) {
        if (this.points.length < 2)
            throw new Error("Registre pelo menos dois pontos antes de exportar a trilha.");
        return createGpx(name, this.points);
    }
    clear() { this.points = []; this.startedAt = null; this.stoppedAt = null; this.adaptivePolicy.reset(); }
}
