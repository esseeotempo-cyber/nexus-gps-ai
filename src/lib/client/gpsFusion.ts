import type { LngLat } from "../types";
import { distance } from "../geo";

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
  private headingBuffer: { heading: number; weight: number }[] = [];
  private speedBuffer: number[] = [];
  /** Fix rejeitado por salto: se os próximos confirmarem, era túnel/desvio real. */
  private jumpCandidate: { fix: RawFix; count: number } | null = null;

  // Tuning
  private qPos = 14; // process noise position (m^2/s) — alto o bastante p/ não atrasar atrás do carro
  private qVel = 20; // velocity
  private minR = 9; // (3m)^2

  reset() {
    this.state = null;
    this.history = [];
    this.headingBuffer = [];
    this.speedBuffer = [];
    this.lastRaw = null;
    this.jumpCandidate = null;
  }

  // Main entry
  update(raw: RawFix, routeHeading: number | null): FusionResult {
    if (!Number.isFinite(raw.lng) || !Number.isFinite(raw.lat) || !Number.isFinite(raw.accuracy) || raw.accuracy <= 0) {
      return this.predict(raw.time, 80, routeHeading, true);
    }
    // Accuracy ruim não é descartada de vez: entra com peso pequeno (R grande).
    // Só fix absurdamente impreciso fica de fora, e mesmo ele é aceito se for
    // o único sinal há muito tempo (melhor uma posição grosseira que nenhuma).
    const gapS = this.state ? (raw.time - this.state.t) / 1000 : Infinity;
    if (raw.accuracy > 150 && gapS < 12) {
      return this.predict(raw.time, Math.min(150, raw.accuracy), routeHeading, true);
    }
    const effAccuracy = Math.min(raw.accuracy, 100);

    if (this.state) {
      const prev = fromLocal(this.state.x, this.state.y, this.state.originLat, this.state.originLng);
      const dtReal = Math.max(0.05, (raw.time - this.state.t) / 1000);
      const dist = distance([prev[0], prev[1]], [raw.lng, raw.lat]);
      const measuredSpeed = raw.speed !== null && Number.isFinite(raw.speed) ? Math.max(0, raw.speed) : 0;
      const expectedSpeed = Math.max(this.stateSpeed(), measuredSpeed);
      // Salto implausível: distância maior que o carro poderia andar no tempo
      // decorrido (com folga pela accuracy). Gap longo (túnel, tela apagada)
      // nunca rejeita: o carro teve tempo de ir longe de verdade.
      const maxJump = Math.max(18, expectedSpeed * Math.min(dtReal, 5) * 2.2 + Math.min(30, effAccuracy * 1.15));
      const implausible = dtReal < 12 && dist > maxJump && (effAccuracy > 12 || dist > 45);
      if (implausible) {
        // Não trava para sempre: se fixes seguintes forem consistentes com o
        // candidato (perto dele e em velocidade plausível), aceita a nova
        // posição — era saída de túnel ou correção real do GPS.
        const cand = this.jumpCandidate;
        if (cand) {
          const candDt = Math.max(0.05, (raw.time - cand.fix.time) / 1000);
          const candDist = distance([cand.fix.lng, cand.fix.lat], [raw.lng, raw.lat]);
          const consistent = candDist <= Math.max(30, effAccuracy + cand.fix.accuracy) + 45 * candDt;
          this.jumpCandidate = consistent ? { fix: raw, count: cand.count + 1 } : { fix: raw, count: 1 };
        } else {
          this.jumpCandidate = { fix: raw, count: 1 };
        }
        if (this.jumpCandidate.count >= 3) {
          this.jumpCandidate = null;
          this.state = null;
          this.history = [];
          this.headingBuffer = [];
        } else {
          return this.predict(raw.time, Math.max(effAccuracy * 2, 35), routeHeading, true);
        }
      } else {
        this.jumpCandidate = null;
      }
      // Heading disagreement on a poor fix: retain the prediction rather than snapping sideways.
      if (this.state && routeHeading !== null && raw.heading !== null && Number.isFinite(raw.heading) && expectedSpeed > 3) {
        const diff = Math.abs(((raw.heading - routeHeading + 540) % 360) - 180);
        if (diff > 70 && effAccuracy > 18 && dtReal < 12) {
          return this.predict(raw.time, effAccuracy * 1.8, routeHeading, true);
        }
      }
    }

    // Only accepted fixes participate in the smoothing history.
    this.history.push(raw);
    if (this.history.length > 8) this.history.shift();
    this.lastRaw = raw;

    // Heading parado é ruído: só entra andando, ponderado por velocidade e accuracy.
    const speedForHeading = raw.speed !== null && Number.isFinite(raw.speed) ? raw.speed : this.stateSpeed();
    if (raw.heading !== null && Number.isFinite(raw.heading) && speedForHeading > 2) {
      const weight = Math.min(3, speedForHeading / 4) * (effAccuracy <= 10 ? 1.5 : effAccuracy <= 25 ? 1 : 0.5);
      this.headingBuffer.push({ heading: raw.heading, weight });
      if (this.headingBuffer.length > 5) this.headingBuffer.shift();
    }
    if (raw.speed !== null && Number.isFinite(raw.speed)) {
      this.speedBuffer.push(raw.speed);
      if (this.speedBuffer.length > 5) this.speedBuffer.shift();
    }

    return this.predictAndUpdate(raw, routeHeading, effAccuracy);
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
    // Gap longo: readquire direto no fix novo, sem arrastar a posição antiga.
    if ((now - this.state.t) / 1000 > 5) {
      this.state = null;
      this.headingBuffer = [];
      return this.predictAndUpdate(raw, routeHeading, effAccuracy);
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
    const stationary = (medSpeed ?? 0) < 0.8 && this.stateSpeed() < 1.2;
    if ((medSpeed ?? 0) < 1.5 && effAccuracy < 12) R *= 1.6;
    // Parado, o GPS passeia em volta do carro: posição quase congelada e
    // velocidade zerada, para o marcador não tremer nem girar à toa.
    if (stationary) R *= 7;
    // If multiple recent fixes cluster, trust more
    if (this.history.length >= 4) {
      const spread = median(this.history.slice(-4).map((h) => h.accuracy));
      if (spread < 12) R *= 0.85;
    }

    const kx = pxPred / (pxPred + R);
    const ky = pyPred / (pyPred + R);
    // Velocidade medida: speed+heading do aparelho quando existem; senão o
    // deslocamento entre fixes aceitos. (Antes usava a inovação/dt, que
    // subestimava a velocidade e atrasava a pose.)
    let measVx: number | null = null;
    let measVy: number | null = null;
    if (raw.speed !== null && Number.isFinite(raw.speed) && raw.heading !== null && Number.isFinite(raw.heading) && raw.speed > 0.5) {
      const rad = (raw.heading * Math.PI) / 180;
      measVx = Math.sin(rad) * raw.speed;
      measVy = Math.cos(rad) * raw.speed;
    } else if (this.history.length >= 2) {
      const prevFix = this.history[this.history.length - 2];
      const fdt = (raw.time - prevFix.time) / 1000;
      if (fdt > 0.25 && fdt < 3) {
        const [px0, py0] = toLocal(prevFix.lng, prevFix.lat, s.originLat, s.originLng);
        const vx = (mx - px0) / fdt;
        const vy = (my - py0) / fdt;
        if (Math.hypot(vx, vy) < 75) { measVx = vx; measVy = vy; }
      }
    }
    const kV = stationary ? 0.85 : effAccuracy <= 10 ? 0.7 : effAccuracy <= 25 ? 0.4 : 0.22;
    const targetVx = stationary ? 0 : measVx;
    const targetVy = stationary ? 0 : measVy;
    const clampDelta = (v: number) => Math.max(-6 * Math.max(dt, 0.4), Math.min(6 * Math.max(dt, 0.4), v));

    this.state = {
      ...s,
      x: predX + kx * (mx - predX),
      y: predY + ky * (my - predY),
      vx: targetVx === null ? s.vx : s.vx + kV * clampDelta(targetVx - s.vx),
      vy: targetVy === null ? s.vy : s.vy + kV * clampDelta(targetVy - s.vy),
      px: (1 - kx) * pxPred,
      py: (1 - ky) * pyPred,
      pvx: (1 - kV) * pvxPred,
      pvy: (1 - kV) * pvyPred,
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
    const acc = Math.min(150, Math.max(inflatedAcc, Math.sqrt(this.state.px + this.state.py) + dt * 3));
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
    let sx = 0, sy = 0;
    for (const { heading, weight } of this.headingBuffer) {
      const rad = (heading * Math.PI) / 180;
      sx += Math.sin(rad) * weight;
      sy += Math.cos(rad) * weight;
    }
    const norm = ((Math.atan2(sx, sy) * 180) / Math.PI + 360) % 360;
    // Perto da rota e devagar, o rumo da via é mais confiável que o do GPS.
    if (routeHeading !== null && this.stateSpeed() < 3) {
      const diff = ((norm - routeHeading + 540) % 360) - 180;
      if (Math.abs(diff) < 35) return (routeHeading + diff * 0.65 + 360) % 360;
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
