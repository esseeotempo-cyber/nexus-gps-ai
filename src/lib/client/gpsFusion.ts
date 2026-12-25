import type { LngLat } from "@/lib/types";
import { bearing, distance } from "@/lib/geo";

// Minimal, phone-friendly sensor fusion for web GPS.
// Browser only exposes one fused fix, but we can still improve it by
// smoothing, outlier rejection, and map-heading awareness.

export type RawFix = {
  lng: number;
  lat: number;
  accuracy: number; // meters, 68% CEP
  heading: number | null; // degrees, may be NaN
  speed: number | null; // m/s
  time: number; // performance.now()
};

export type FusionResult = {
  lng: number;
  lat: number;
  accuracy: number; // filtered accuracy estimate
  speed: number;
  heading: number | null;
  quality: "excelente" | "boa" | "fraca" | "sem sinal";
  stale: boolean;
};

type State = {
  x: number; // meters local easting
  y: number; // meters local northing
  vx: number;
  vy: number;
  // covariance diag
  px: number;
  py: number;
  pvx: number;
  pvy: number;
  t: number;
  originLat: number;
  originLng: number;
};

// Local tangent plane conversion (cheap, good for <50km)
function toLocal(lng: number, lat: number, originLat: number, originLng: number): [number, number] {
  const kx = 111320 * Math.cos((originLat * Math.PI) / 180);
  const ky = 110574;
  return [(lng - originLng) * kx, (lat - originLat) * ky];
}
function fromLocal(x: number, y: number, originLat: number, originLng: number): LngLat {
  const kx = 111320 * Math.cos((originLat * Math.PI) / 180);
  const ky = 110574;
  return [originLng + x / kx, originLat + y / ky];
}

function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export class GpsFuser {
  private state: State | null = null;
  private history: RawFix[] = [];
  private lastRaw: RawFix | null = null;
  private headingBuffer: number[] = [];
  private speedBuffer: number[] = [];

  // Tuning
  private qPos = 2.5; // process noise position (m^2/s)
  private qVel = 4; // velocity
  private minR = 9; // (3m)^2

  reset() {
    this.state = null;
    this.history = [];
    this.headingBuffer = [];
    this.speedBuffer = [];
    this.lastRaw = null;
  }

  // Main entry
  update(raw: RawFix, routeHeading: number | null): FusionResult {
    // Reject malformed or very weak fixes before they can contaminate the filter.
    if (
      !Number.isFinite(raw.lng) ||
      !Number.isFinite(raw.lat) ||
      !Number.isFinite(raw.accuracy) ||
      raw.accuracy <= 0 ||
      raw.accuracy > 75
    ) {
      return this.predict(raw.time, Math.max(60, raw.accuracy || 60), routeHeading, true);
    }

    // Reject physically implausible jumps using the elapsed time and current motion.
    // A bad fix is not added to history and does not replace lastRaw.
    if (this.state) {
      const prev = fromLocal(this.state.x, this.state.y, this.state.originLat, this.state.originLng);
      const dt = Math.max(0.05, Math.min(5, (raw.time - this.state.t) / 1000));
      const dist = distance([prev[0], prev[1]], [raw.lng, raw.lat]);
      const measuredSpeed = raw.speed !== null && Number.isFinite(raw.speed) ? Math.max(0, raw.speed) : 0;
      const expectedSpeed = Math.max(this.stateSpeed(), measuredSpeed);
      const maxJump = Math.max(18, expectedSpeed * dt * 2.2 + Math.min(30, raw.accuracy * 1.15));
      if (dist > maxJump && (raw.accuracy > 12 || dist > 45)) {
        return this.predict(raw.time, Math.max(raw.accuracy * 2, 35), routeHeading, true);
      }
      // Heading disagreement on a poor fix: retain the prediction rather than snapping sideways.
      if (routeHeading !== null && raw.heading !== null && Number.isFinite(raw.heading)) {
        const diff = Math.abs(((raw.heading - routeHeading + 540) % 360) - 180);
        if (diff > 70 && raw.accuracy > 18) {
          return this.predict(raw.time, raw.accuracy * 1.8, routeHeading, true);
        }
      }
    }

    // Only accepted fixes participate in the smoothing history.
    this.history.push(raw);
    if (this.history.length > 8) this.history.shift();
    this.lastRaw = raw;

    if (raw.heading !== null && Number.isFinite(raw.heading)) {
      this.headingBuffer.push(raw.heading);
      if (this.headingBuffer.length > 5) this.headingBuffer.shift();
    }
    if (raw.speed !== null && Number.isFinite(raw.speed)) {
      this.speedBuffer.push(raw.speed);
      if (this.speedBuffer.length > 5) this.speedBuffer.shift();
    }

    return this.predictAndUpdate(raw, routeHeading, raw.accuracy);
  }

  private stateSpeed() {
    if (!this.state) return 0;
    return Math.hypot(this.state.vx, this.state.vy);
  }

  private predictAndUpdate(raw: RawFix, routeHeading: number | null, effAccuracy: number): FusionResult {
    const now = raw.time;
    if (!this.state) {
      this.state = {
        originLat: raw.lat,
        originLng: raw.lng,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        px: effAccuracy * effAccuracy,
        py: effAccuracy * effAccuracy,
        pvx: 25,
        pvy: 25,
        t: now,
      };
      // Recompute local with origin set
      const [x, y] = toLocal(raw.lng, raw.lat, this.state.originLat, this.state.originLng);
      this.state.x = x;
      this.state.y = y;
      return this.toResult(false);
    }
    // Predict
    const dt = Math.max(0, Math.min(3, (now - this.state.t) / 1000));
    const s = this.state;
    // If we have device heading, let it influence velocity heading when speed is very low (helps at start)
    const predX = s.x + s.vx * dt;
    const predY = s.y + s.vy * dt;
    // Cov grows
    // Simplified: px += qPos*dt + pvx*dt^2 etc.
    const pxPred = s.px + this.qPos * dt + s.pvx * dt * dt;
    const pyPred = s.py + this.qPos * dt + s.pvy * dt * dt;
    const pvxPred = s.pvx + this.qVel * dt;
    const pvyPred = s.pvy + this.qVel * dt;

    // Measurement
    const [mx, my] = toLocal(raw.lng, raw.lat, s.originLat, s.originLng);
    // Adaptive R: accuracy^2, but tighten when speed is consistent and heading aligns
    let R = Math.max(this.minR, effAccuracy * effAccuracy);
    // At low speed (<2 m/s), GPS wanders: de-weight position
    const medSpeed = this.speedBuffer.length ? median(this.speedBuffer) : raw.speed ?? 0;
    if ((medSpeed ?? 0) < 1.5 && effAccuracy < 12) R *= 1.6;
    // If multiple recent fixes cluster, trust more
    if (this.history.length >= 4) {
      const spread = median(this.history.slice(-4).map((h) => h.accuracy));
      if (spread < 12) R *= 0.85;
    }

    const kx = pxPred / (pxPred + R);
    const ky = pyPred / (pyPred + R);
    // Velocity update via position delta if heading reliable
    // Estimate velocity from position innovation
    const vxInnov = dt > 0.2 ? (mx - predX) / dt : 0;
    const vyInnov = dt > 0.2 ? (my - predY) / dt : 0;
    const kVx = pvxPred / (pvxPred + R * 0.6);
    const kVy = pvyPred / (pvyPred + R * 0.6);

    // Cap velocity innovation to avoid spikes
    const maxA = 4; // m/s^2 plausible
    const clampInnov = (v: number) => Math.max(-maxA * dt, Math.min(maxA * dt, v));

    this.state = {
      ...s,
      x: predX + kx * (mx - predX),
      y: predY + ky * (my - predY),
      vx: s.vx + kVx * clampInnov(vxInnov - s.vx),
      vy: s.vy + kVy * clampInnov(vyInnov - s.vy),
      px: (1 - kx) * pxPred,
      py: (1 - ky) * pyPred,
      pvx: (1 - kVx) * pvxPred,
      pvy: (1 - kVy) * pvyPred,
      t: now,
    };

    // Rebase origin if drifted far (>2km) to keep numeric stability
    if (Math.hypot(this.state.x, this.state.y) > 2000) {
      const [nlng, nlat] = fromLocal(this.state.x, this.state.y, this.state.originLat, this.state.originLng);
      this.state.originLat = nlat;
      this.state.originLng = nlng;
      this.state.x = 0;
      this.state.y = 0;
    }

    return this.toResult(false, routeHeading);
  }

  private predict(time: number, inflatedAcc: number, routeHeading: number | null, markStale = false): FusionResult {
    if (!this.state) {
      return {
        lng: this.lastRaw?.lng ?? 0,
        lat: this.lastRaw?.lat ?? 0,
        accuracy: inflatedAcc,
        speed: 0,
        heading: null,
        quality: "sem sinal",
        stale: true,
      };
    }
    const dt = Math.max(0, Math.min(2.5, (time - this.state.t) / 1000));
    const x = this.state.x + this.state.vx * dt;
    const y = this.state.y + this.state.vy * dt;
    const [lng, lat] = fromLocal(x, y, this.state.originLat, this.state.originLng);
    const sp = Math.hypot(this.state.vx, this.state.vy);
    // Decay accuracy when stale
    const acc = Math.min(120, Math.sqrt(this.state.px + this.state.py) + dt * 3);
    return {
      lng,
      lat,
      accuracy: acc,
      speed: sp,
      heading: this.smoothedHeading(routeHeading),
      quality: this.quality(acc, time),
      stale: markStale,
    };
  }

  // Called from engine tick between fixes
  extrapolate(now: number, routeHeading: number | null): FusionResult {
    if (!this.state || !this.lastRaw) {
      return {
        lng: 0,
        lat: 0,
        accuracy: 80,
        speed: 0,
        heading: null,
        quality: "sem sinal",
        stale: true,
      };
    }
    const dt = (now - this.state.t) / 1000;
    if (dt < 0.05) return this.toResult(false, routeHeading);
    if (dt > 2.2) return this.predict(now, this.lastRaw.accuracy * 2, routeHeading, dt > 4);
    // quick predict without update
    const x = this.state.x + this.state.vx * dt;
    const y = this.state.y + this.state.vy * dt;
    const [lng, lat] = fromLocal(x, y, this.state.originLat, this.state.originLng);
    return {
      lng,
      lat,
      accuracy: Math.min(90, Math.sqrt(this.state.px + this.state.py) + dt * 2),
      speed: this.stateSpeed(),
      heading: this.smoothedHeading(routeHeading),
      quality: this.quality(Math.sqrt(this.state.px), now),
      stale: false,
    };
  }

  private smoothedHeading(routeHeading: number | null): number | null {
    if (!this.headingBuffer.length) return routeHeading;
    // circular median-ish: average sin/cos
    let sx = 0, sy = 0;
    for (const h of this.headingBuffer) {
      const rad = (h * Math.PI) / 180;
      sx += Math.sin(rad);
      sy += Math.cos(rad);
    }
    const avg = (Math.atan2(sx, sy) * 180) / Math.PI;
    const norm = (avg + 360) % 360;
    // Blend with route heading when moving slowly (map heading more reliable)
    if (routeHeading !== null && this.stateSpeed() < 3) {
      const diff = ((norm - routeHeading + 540) % 360) - 180;
      if (Math.abs(diff) < 35) return routeHeading * 0.35 + norm * 0.65;
    }
    return norm;
  }

  private toResult(stale: boolean, routeHeading: number | null = null): FusionResult {
    if (!this.state) throw new Error("no state");
    const [lng, lat] = fromLocal(this.state.x, this.state.y, this.state.originLat, this.state.originLng);
    const acc = Math.sqrt((this.state.px + this.state.py) / 2);
    return {
      lng,
      lat,
      accuracy: acc,
      speed: this.stateSpeed(),
      heading: this.smoothedHeading(routeHeading),
      quality: this.quality(acc, this.state.t),
      stale,
    };
  }

  private quality(acc: number, time: number): FusionResult["quality"] {
    const age = (performance.now() - time) / 1000;
    if (age > 8 || acc > 55) return "sem sinal";
    if (acc <= 12 && age < 3) return "excelente";
    if (acc <= 28) return "boa";
    return "fraca";
  }
}
