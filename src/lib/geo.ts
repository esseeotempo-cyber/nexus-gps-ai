import type { Curve, Direction, LngLat, RoadSpan } from "./types";

const R = 6371008.8;
const rad = Math.PI / 180;

export function distance(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a: LngLat, b: LngLat): number {
  const dLng = (b[0] - a[0]) * rad;
  const y = Math.sin(dLng) * Math.cos(b[1] * rad);
  const x =
    Math.cos(a[1] * rad) * Math.sin(b[1] * rad) -
    Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dLng);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** Diferença assinada em graus, positiva = direita. */
export function angleDiff(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

export function cumulative(coords: LngLat[]): number[] {
  const out = new Array<number>(coords.length);
  out[0] = 0;
  for (let i = 1; i < coords.length; i++) out[i] = out[i - 1] + distance(coords[i - 1], coords[i]);
  return out;
}

/** Linha com distâncias acumuladas e consultas O(log n). */
export class Path {
  readonly cum: number[];
  readonly length: number;
  constructor(readonly coords: LngLat[]) {
    this.cum = cumulative(coords);
    this.length = this.cum[this.cum.length - 1] ?? 0;
  }

  private indexAt(d: number): number {
    let lo = 0;
    let hi = this.cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  at(d: number): LngLat {
    const c = this.coords;
    if (c.length === 1 || d <= 0) return c[0];
    if (d >= this.length) return c[c.length - 1];
    const i = this.indexAt(d);
    const seg = this.cum[i + 1] - this.cum[i] || 1;
    const f = (d - this.cum[i]) / seg;
    return [c[i][0] + (c[i + 1][0] - c[i][0]) * f, c[i][1] + (c[i + 1][1] - c[i][1]) * f];
  }

  /** Rumo suavizado: olha um pouco à frente e atrás para não saltar nos vértices. */
  headingAt(d: number, window = 6): number {
    const a = Math.max(0, Math.min(this.length - 0.5, d - window));
    const b = Math.min(this.length, Math.max(0.5, d + window));
    return bearing(this.at(a), this.at(b));
  }

  slice(from: number, to: number): LngLat[] {
    const a = Math.max(0, from);
    const b = Math.min(this.length, to);
    if (b <= a) return [this.at(a), this.at(a)];
    const out: LngLat[] = [this.at(a)];
    for (let i = this.indexAt(a) + 1; i < this.cum.length && this.cum[i] < b; i++) {
      if (this.cum[i] > a) out.push(this.coords[i]);
    }
    out.push(this.at(b));
    return out;
  }

  /** Projeta um ponto na linha, opcionalmente dentro de uma janela em metros. */
  snap(p: LngLat, from = 0, to = this.length): { at: number; offset: number } {
    const kx = 111320 * Math.cos(p[1] * rad);
    const ky = 110574;
    let best = { at: from, offset: Infinity };
    const start = this.indexAt(Math.max(0, from));
    for (let i = start; i < this.coords.length - 1 && this.cum[i] <= to; i++) {
      const ax = (this.coords[i][0] - p[0]) * kx;
      const ay = (this.coords[i][1] - p[1]) * ky;
      const bx = (this.coords[i + 1][0] - p[0]) * kx;
      const by = (this.coords[i + 1][1] - p[1]) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const f = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const off = Math.hypot(ax + dx * f, ay + dy * f);
      if (off < best.offset) {
        best = { at: this.cum[i] + (this.cum[i + 1] - this.cum[i]) * f, offset: off };
      }
    }
    return best;
  }
}

export function decodePolyline(str: string, precision = 6): LngLat[] {
  const factor = 10 ** precision;
  const out: LngLat[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = str.charCodeAt(i++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next();
    lng += next();
    out.push([lng / factor, lat / factor]);
  }
  return out;
}

export function encodePolyline(coords: LngLat[], precision = 6): string {
  const factor = 10 ** precision;
  let out = "";
  let pLat = 0;
  let pLng = 0;
  const push = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 32) {
      out += String.fromCharCode((32 | (v & 31)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of coords) {
    const a = Math.round(lat * factor);
    const b = Math.round(lng * factor);
    push(a - pLat);
    push(b - pLng);
    pLat = a;
    pLng = b;
  }
  return out;
}

export function directionFromAngle(diff: number): Direction {
  const a = Math.abs(diff);
  const side = diff > 0 ? "right" : "left";
  if (a < 20) return "straight";
  if (a < 50) return `slight-${side}`;
  if (a < 125) return side;
  if (a < 165) return `sharp-${side}`;
  return "uturn";
}

export function spanAt(spans: RoadSpan[] | null, d: number): RoadSpan | null {
  if (!spans?.length) return null;
  let lo = 0;
  let hi = spans.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].to < d) lo = mid + 1;
    else hi = mid;
  }
  return spans[lo];
}

/**
 * Detecta curvas na geometria da via. Reamostra a linha a cada 15 m, agrupa
 * mudanças de rumo no mesmo sentido e estima a velocidade confortável com
 * aceleração lateral de 2,2 m/s². Manobras são excluídas: elas já têm instrução.
 */
export function detectCurves(path: Path, maneuvers: number[], spans: RoadSpan[] | null): Curve[] {
  const step = 15;
  const n = Math.floor(path.length / step);
  if (n < 5) return [];
  const pts: LngLat[] = [];
  for (let i = 0; i <= n; i++) pts.push(path.at(i * step));
  const turn = new Array<number>(n + 1).fill(0);
  for (let i = 1; i < n; i++) turn[i] = angleDiff(bearing(pts[i - 1], pts[i]), bearing(pts[i], pts[i + 1]));

  const curves: Curve[] = [];
  let i = 1;
  let m = 0;
  while (i < n) {
    if (Math.abs(turn[i]) < 2.5) {
      i++;
      continue;
    }
    const sign = Math.sign(turn[i]);
    let j = i;
    let total = 0;
    let peak = 0;
    while (j < n && Math.sign(turn[j]) === sign && Math.abs(turn[j]) >= 1.5) {
      total += Math.abs(turn[j]);
      // Média de duas amostras reduz ruído de vértices isolados.
      peak = Math.max(peak, (Math.abs(turn[j]) + Math.abs(turn[j + 1] ?? 0)) / 2);
      j++;
    }
    const at = i * step;
    const end = j * step;
    while (m < maneuvers.length && maneuvers[m] < at - 45) m++;
    const nearManeuver = m < maneuvers.length && maneuvers[m] <= end + 45;
    if (total >= 28 && !nearManeuver) {
      const radius = step / Math.max(0.01, peak * rad);
      const advisory = Math.max(20, Math.round((Math.sqrt(2.2 * radius) * 3.6) / 10) * 10);
      if (radius < 300) {
        const span = spanAt(spans, at);
        const flow = span?.limit ?? span?.speed ?? 60;
        curves.push({
          at,
          end,
          side: sign > 0 ? "right" : "left",
          radius: Math.round(radius),
          angle: Math.round(total),
          advisory,
          dangerous: flow - advisory >= 20,
        });
      }
    }
    i = Math.max(j, i + 1);
  }
  return curves;
}
