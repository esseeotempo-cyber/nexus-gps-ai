import { angleDiff, distance, Path, spanAt } from "@/lib/geo";
import { Guidance, type Prompt, type Stage } from "@/lib/guidance";
import type { Curve, LngLat, RoadSpan, RouteOption, Step } from "@/lib/types";
import { GpsFuser, type FusionResult } from "./gpsFusion";
import { calibratedSpeedKmh } from "./speedCalibration";
import { playUserVoice } from "./userVoice";

export type Mode = "gps" | "simulation";

/** Posição interpolada, lida a cada quadro pelos renderizadores. */
export type Pose = { lng: number; lat: number; heading: number; speed: number; at: number };

export type NavState = {
  mode: Mode;
  status: "waiting" | "active" | "arrived";
  paused: boolean;
  rate: number;
  at: number;
  speedKmh: number;
  accuracy: number;
  weakSignal: boolean;
  offRoute: boolean;
  remainingM: number;
  remainingS: number;
  /** Chegada prevista (epoch em ms). */
  eta: number;
  next: { step: Step; then: Step | null; distance: number } | null;
  stage: Stage;
  span: RoadSpan | null;
  curve: (Curve & { in: number }) | null;
  // new fields
  gpsQuality: FusionResult["quality"];
  gpsStale: boolean;
  gpsError: string | null;
};

export type DriveSummary = {
  distanceM: number;
  durationS: number;
  overspeedPct: number;
  hardBrakes: number;
  reroutes: number;
};

type Hooks = {
  onState: (s: NavState) => void;
  onPrompt: (p: Prompt) => void;
  onOffRoute: (p: LngLat) => void;
  onGpsError: (message: string) => void;
};

const MANEUVER_SPEED: Record<string, number> = {
  uturn: 14,
  roundabout: 24,
  turn: 22,
  ramp: 45,
  fork: 60,
  merge: 60,
  stop: 0,
  arrive: 0,
};

/**
 * Motor de navegação. Projeta o GPS (ou a simulação) na rota, decide instruções e
 * publica o estado cinco vezes por segundo; a pose fica disponível a cada quadro.
 */
export class NavEngine {
  readonly path: Path;
  pose: Pose;
  private guidance: Guidance;
  private at = 0;
  private speed = 0;
  private accuracy = 5;
  private gpsQuality: FusionResult["quality"] = "sem sinal";
  private gpsStale = false;
  private gpsError: string | null = null;
  private paused = false;
  private rate = 1;
  private lead = 1;
  private speedCorrectionKmh = 35;
  private status: NavState["status"];
  private offCount = 0;
  private rerouting = false;
  private lastFix = 0;
  private fixAt = 0;
  private lastPos: LngLat | null = null;
  private lastFixStamp = 0;
  /** Depois de um recálculo, o primeiro fix fecha o trecho desde o motor anterior. */
  private gapPending = false;
  private fuser = new GpsFuser();
  /** Fora da margem de snap, a pose mostra a posição real (não esconde desvio). */
  private realPos: LngLat | null = null;
  private realHeading: number | null = null;
  private watch: number | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private frame = 0;
  private lastFrame = 0;
  private lastPublish = 0;
  private stopUntil = 0;
  private stopIndex = -1;
  private stats = { meters: 0, seconds: 0, over: 0, brakes: 0, brakeCooldown: 0 };
  reroutes = 0;

  // Heading fusion
  private deviceHeading: number | null = null;
  private lastDeviceHeadingTime = 0;

  constructor(
    readonly route: RouteOption,
    readonly mode: Mode,
    private readonly hooks: Hooks,
    lead: number,
  ) {
    this.path = new Path(route.coords);
    this.guidance = new Guidance(route.steps, route.curves);
    this.lead = lead;
    this.status = mode === "gps" ? "waiting" : "active";
    const [lng, lat] = route.coords[0];
    this.pose = { lng, lat, heading: this.path.headingAt(0), speed: 0, at: 0 };
  }

  start() {
    if (this.mode === "gps") this.startGps();
    this.lastFrame = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.25, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.tick(dt, now);
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
    this.publish();
  }

  stop() {
    cancelAnimationFrame(this.frame);
    if (this.watch !== null) navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.stopListeningHeading();
  }

  retryGps() {
    if (this.mode !== "gps") return;
    if (this.watch !== null) navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.gpsError = null;
    this.gpsQuality = "sem sinal";
    this.gpsStale = false;
    this.speed = 0;
    this.status = "waiting";
    this.startGps();
    this.publish();
  }

  setPaused(v: boolean) {
    this.paused = v;
    this.publish();
  }
  setRate(v: number) {
    this.rate = v;
    this.publish();
  }
  setLead(v: number) {
    this.lead = v;
  }
  setSpeedCorrection(v: number) {
    this.speedCorrectionKmh = v;
  }
  rerouteFailed() {
    this.rerouting = false;
    this.offCount = 0;
  }

  /** Continua as estatísticas depois de um recálculo. */
  inherit(prev: NavEngine) {
    this.stats = { ...prev.stats };
    this.reroutes = prev.reroutes + 1;
    this.speed = prev.speed;
    this.rate = prev.rate;
    this.speedCorrectionKmh = prev.speedCorrectionKmh;
    this.fuser = prev.fuser; // keep fusion state for continuity
    // Sem isto, o trecho dirigido durante o recálculo sumia da quilometragem.
    this.lastFix = prev.lastFix;
    this.lastPos = prev.lastPos;
    this.lastFixStamp = prev.lastFixStamp;
    this.gapPending = prev.lastPos !== null;
  }

  summary(): DriveSummary {
    const { meters, seconds, over, brakes } = this.stats;
    return {
      distanceM: Math.round(meters),
      durationS: Math.round(seconds),
      overspeedPct: seconds ? Math.min(100, Math.round((100 * over) / seconds)) : 0,
      hardBrakes: brakes,
      reroutes: this.reroutes,
    };
  }

  private startGps() {
    if (!("geolocation" in navigator)) {
      this.reportGpsError("Este dispositivo não oferece localização.");
      return;
    }
    // High accuracy, but with sane maximumAge to avoid stale cache
    this.watch = navigator.geolocation.watchPosition(
      (p) => this.onFix(p),
      (e) =>
        this.reportGpsError(
          e.code === e.PERMISSION_DENIED
            ? "Localização bloqueada. Libere o acesso nas configurações do navegador para navegar com GPS."
            : e.code === 2
              ? "Sinal de GPS fraco. Vá para área aberta e ative alta precisão."
              : "Sinal de GPS indisponível. Tentando de novo.",
        ),
      { enableHighAccuracy: true, maximumAge: 800, timeout: 20000 },
    );
    this.startListeningHeading();
    // Fallback poll: watchPosition sometimes stalls in background; also poll getCurrentPosition every 5s
    this.pollTimer = setTimeout(this.pollGps, 5000);
  }

  private pollGps = () => {
    if (this.status === "arrived" || this.watch === null) return;
    navigator.geolocation.getCurrentPosition(
      (p) => this.onFix(p),
      (e) => {
        if (e.code === e.PERMISSION_DENIED || !this.gpsError) {
          this.reportGpsError(
            e.code === e.PERMISSION_DENIED
              ? "Localização bloqueada. Libere o acesso nas configurações do navegador para navegar com GPS."
              : e.code === 2
                ? "O GPS ainda não encontrou sua posição. Vá para um local aberto e tente novamente."
                : "O GPS demorou para responder. Confira a localização do aparelho e tente novamente.",
          );
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 },
    );
    this.pollTimer = setTimeout(this.pollGps, 5000);
  };

  private reportGpsError(message: string) {
    const changed = this.gpsError !== message;
    this.gpsError = message;
    this.gpsQuality = "sem sinal";
    this.gpsStale = true;
    this.speed = 0;
    if (changed) this.hooks.onGpsError(message);
    this.publish();
  }

  private startListeningHeading() {
    if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) return;
    const handler = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
      let h: number | null = null;
      if (typeof e.webkitCompassHeading === "number" && !Number.isNaN(e.webkitCompassHeading)) h = e.webkitCompassHeading;
      else if (typeof e.alpha === "number" && e.alpha !== null) h = 360 - e.alpha; // crude
      if (h !== null) {
        this.deviceHeading = h;
        this.lastDeviceHeadingTime = performance.now();
      }
    };
    window.addEventListener("deviceorientation", handler as EventListener, true);
    // store remover
    (this as any)._headingHandler = handler;
  }
  private stopListeningHeading() {
    const h = (this as any)._headingHandler;
    if (h) window.removeEventListener("deviceorientation", h, true);
  }
  private getHeadingForFusion(rawHeading: number | null): number | null {
    if (rawHeading !== null && Number.isFinite(rawHeading)) return rawHeading;
    // Use device compass if recent and speed low (when GPS heading unreliable)
    if (this.deviceHeading !== null && performance.now() - this.lastDeviceHeadingTime < 2000 && this.speed < 2) {
      return this.deviceHeading;
    }
    return null;
  }

  private onFix(p: GeolocationPosition) {
    // watchPosition e o poll de reserva entregam o mesmo fix duas vezes.
    if (p.timestamp && p.timestamp === this.lastFixStamp) return;
    this.lastFixStamp = p.timestamp;
    this.gpsError = null;
    const now = performance.now();
    const routeHeading = this.path.headingAt(this.at, 8);
    const rawHeading = p.coords.heading !== null && !Number.isNaN(p.coords.heading) ? p.coords.heading : null;
    const fusedHeading = this.getHeadingForFusion(rawHeading);
    const fused = this.fuser.update(
      {
        lng: p.coords.longitude,
        lat: p.coords.latitude,
        accuracy: Math.max(3, p.coords.accuracy ?? 30),
        heading: fusedHeading,
        speed: p.coords.speed ?? null,
        time: now,
      },
      routeHeading,
    );

    this.accuracy = fused.accuracy;
    this.gpsQuality = fused.quality;
    this.gpsStale = fused.stale;

    const here: LngLat = [fused.lng, fused.lat];

    // Map matching with heading-aware window
    // Prefer local window first to avoid jumping to parallel road
    const sinceFix = this.lastFix ? (now - this.lastFix) / 1000 : 0;
    const windowAhead = Math.max(650, Math.min(this.path.length, sinceFix * 45 + 250));
    let snap = this.path.snap(here, Math.max(0, this.at - 90), this.at + windowAhead);
    // If offset large, try global but with heading penalty
    if (snap.offset > 28) {
      const global = this.path.snap(here);
      // Score = offset + headingDiff*0.6
      const localHeading = this.path.headingAt(snap.at, 8);
      const globalHeading = this.path.headingAt(global.at, 8);
      const fusedH = fused.heading ?? routeHeading ?? localHeading;
      const localDiff = Math.abs(((fusedH - localHeading + 540) % 360) - 180);
      const globalDiff = Math.abs(((fusedH - globalHeading + 540) % 360) - 180);
      const localScore = snap.offset + localDiff * 0.55;
      const globalScore = global.offset + globalDiff * 0.55 - 8; // bias to stay on route
      if (globalScore + 12 < localScore && global.offset < snap.offset) snap = global;
    }

    const limit = Math.max(22, Math.min(90, fused.accuracy * 1.25));
    if (snap.offset > limit) {
      this.offCount++;
      if (this.offCount >= 3 && !this.rerouting && fused.accuracy < 65 && fused.quality !== "sem sinal") {
        this.rerouting = true;
        this.hooks.onOffRoute(here);
      }
    } else {
      // gradually decay offCount
      this.offCount = Math.max(0, this.offCount - 1);
      if (this.offCount === 0) this.rerouting = false;
    }

    // If stale, don't advance guidance, use dead reckoning
    if (fused.stale) {
      // keep speed from fuser extrapolation
      this.speed = fused.speed;
      return;
    }

    const dt = this.lastFix ? (now - this.lastFix) / 1000 : 0;
    // Speed: prefer fused speed, but clamp to plausible vs position delta
    let nextSpeed = fused.speed;
    if (dt > 0 && this.status === "active") {
      // Quilometragem: antes, fix com mais de 4 s de intervalo era descartado
      // inteiro (tela apagada/sinal fraco = km perdidos; carro 40, app 29).
      // Agora o trecho conta sempre, limitado ao fisicamente plausível:
      // teto pela velocidade no intervalo, sem contar salto de GPS nem
      // tremida parado, e descontando correção para trás.
      const routeDelta = snap.at - this.fixAt;
      const gpsDelta = this.lastPos ? distance(this.lastPos, here) : 0;
      const avgSpeed = (this.speed + nextSpeed) / 2;
      const cap = Math.max(20, Math.max(this.speed, nextSpeed) * dt * 1.6 + 15, 12 * dt + 15);
      const hardCap = 75 * dt + 20;
      let meters: number;
      if (this.gapPending) {
        // Recálculo: a rota mudou, vale o deslocamento real do GPS.
        meters = Math.min(gpsDelta, hardCap);
      } else if (snap.offset > limit) {
        // Fora da rota (desvio): conta o que o carro andou de verdade.
        meters = Math.min(gpsDelta, Math.max(cap, Math.min(hardCap, gpsDelta)));
      } else if (routeDelta >= 0) {
        meters = Math.min(routeDelta, Math.max(cap, Math.min(hardCap, routeDelta)));
        // Salto de projeção sem deslocamento real não vira km: o avanço na
        // rota não pode passar muito do deslocamento do GPS (curva inclusa).
        if (this.lastPos) meters = Math.min(meters, gpsDelta * 1.4 + 60);
        // GPS esparso corta curva na projeção; a velocidade média corrige.
        if (dt > 4) meters = Math.max(meters, Math.min(avgSpeed * dt, hardCap));
      } else {
        meters = Math.max(routeDelta, -Math.min(30, cap));
      }
      const stopped = this.speed < 0.7 && nextSpeed < 0.7;
      if (stopped && Math.abs(meters) < 8) meters = 0;
      const posSpeed = Math.max(0, routeDelta) / dt;
      if (dt < 4 && Math.abs(nextSpeed - posSpeed) > 5 && fused.accuracy > 20) {
        nextSpeed = nextSpeed * 0.35 + posSpeed * 0.65;
      }
      this.account(dt, this.speed, nextSpeed, meters);
      this.gapPending = false;
    }
    nextSpeed = Math.min(70, Math.max(0, nextSpeed));
    this.speed = nextSpeed;
    this.lastFix = now;
    this.fixAt = snap.at;
    this.lastPos = here;

    // Snap na rota só dentro da margem: perto da via, o marcador cola no
    // traçado e some a tremida lateral do GPS. Fora da margem é desvio de
    // verdade — a pose mostra a posição real, para o motorista ver que saiu
    // (e o pedido de autorização de nova rota continuar fazendo sentido).
    const SNAP_MARGIN_M = 40;
    if (snap.offset <= SNAP_MARGIN_M) {
      this.realPos = null;
      this.realHeading = null;
      // Keep the vehicle marker attached to the route and suppress small GPS oscillations.
      // While driving, progress is nearly monotonic; allow only a tiny rollback for corrections.
      const candidate = snap.at;
      if (this.status === "active" && dt > 0 && dt < 5) {
        const maxForward = Math.max(10, this.speed * dt * 1.8 + 7);
        const bounded = Math.max(this.at - 2, Math.min(candidate, this.at + maxForward));
        const delta = bounded - this.at;
        const accuracyWeight = fused.accuracy <= 12 ? 0.42 : fused.accuracy <= 25 ? 0.28 : 0.16;
        // Ignore sub-metre jitter and blend larger corrections gradually.
        if (Math.abs(delta) >= 0.8) this.at += delta * accuracyWeight;
      } else {
        this.at = candidate;
      }
    } else if (this.status === "active") {
      this.realPos = here;
      if (fused.heading !== null && fused.speed > 2) this.realHeading = fused.heading;
    }

    if (this.status === "waiting") {
      // Don’t project a far-away fix onto the route (which can falsely put the
      // driver at the destination). A nearby fix or two consistent fixes are required.
      if (snap.offset <= limit && (fused.accuracy < 55 || this.fuserHistoryCount() >= 2)) {
        this.status = "active";
        this.at = snap.at;
        this.guidance = new Guidance(this.route.steps, this.route.curves, snap.at);
      }
    }
  }

  private fuserHistoryCount() {
    return (this.fuser as any).history?.length ?? 0;
  }

  private account(dt: number, before: number, after: number, meters: number) {
    const s = this.stats;
    s.seconds += dt;
    s.meters = Math.max(0, s.meters + meters);
    const limit = spanAt(this.route.spans, this.at)?.limit;
    if (limit && after * 3.6 > limit * 1.08) s.over += dt;
    s.brakeCooldown = Math.max(0, s.brakeCooldown - dt);
    if ((before - after) / dt > 3.4 && s.brakeCooldown === 0) {
      s.brakes++;
      s.brakeCooldown = 4;
    }
  }

  /** Velocidade segura à frente, considerando limite, curvas e manobras. */
  private simTarget(): number {
    const span = spanAt(this.route.spans, this.at);
    let target = (span ? Math.min(span.limit ?? Infinity, Math.max(span.speed, 25)) : 45) / 3.6;
    const cap = (d: number, kmh: number) => {
      if (d < 0) return;
      target = Math.min(target, Math.sqrt((kmh / 3.6) ** 2 + 2 * 1.8 * d));
    };
    for (const c of this.route.curves) {
      if (c.at > this.at + 250) break;
      if (c.end >= this.at) cap(Math.max(0, c.at - this.at), c.advisory);
    }
    for (let i = 0; i < this.route.steps.length; i++) {
      const s = this.route.steps[i];
      if (s.at > this.at + 300) break;
      if (s.kind === "stop" && i <= this.stopIndex) continue;
      const kmh = MANEUVER_SPEED[s.kind];
      if (kmh === undefined || (s.dir === "straight" && s.kind === "turn")) continue;
      if (s.at > this.at - 8) cap(Math.max(0, s.at - this.at), kmh);
    }
    return Math.max(1.5, target);
  }

  private simulate(dt: number) {
    const now = performance.now();
    if (now < this.stopUntil) {
      this.speed = 0;
      return;
    }
    const steps = this.route.steps;
    for (let i = this.stopIndex + 1; i < steps.length; i++) {
      if (steps[i].at > this.at + 4) break;
      if (steps[i].kind === "stop") {
        this.stopIndex = i;
        this.stopUntil = now + 4000 / this.rate;
        return;
      }
    }
    const target = this.simTarget();
    const dv = target - this.speed;
    this.speed += Math.max(-3.2 * dt, Math.min(1.9 * dt, dv));
    this.at = Math.min(this.path.length, this.at + this.speed * dt);
  }

  private tick(dt: number, now: number) {
    if (this.status === "active") {
      if (this.mode === "simulation") {
        if (!this.paused) {
          let left = dt * this.rate;
          while (left > 0) {
            const h = Math.min(0.05, left);
            this.simulate(h);
            left -= h;
          }
        }
      } else {
        // GPS mode: extrapolate between fixes using fuser.
        // Fora da rota de verdade, não avança pelo traçado nem "chega".
        if (this.realPos) {
          // pose real atualizada a cada fix; nada a extrapolar na rota
        } else if (now - this.lastFix < 3500) {
          const ext = this.fuser.extrapolate(now, this.path.headingAt(this.at, 8));
          // Dead reckon a bit
          if (!ext.stale) {
            const goal = this.fixAt + ext.speed * Math.min(2.5, (now - this.lastFix) / 1000);
            // Avanço fluido: persegue a meta firme, mas com passo máximo
            // fisicamente plausível — fix novo não faz o carro pular.
            const maxStep = (Math.max(this.speed, ext.speed) * 1.6 + 3) * dt;
            const want = (goal - this.at) * Math.min(1, dt * 6);
            this.at += Math.max(-maxStep * 0.4, Math.min(maxStep, want));
          } else {
            this.at += (this.fixAt - this.at) * Math.min(1, dt * 1.2);
          }
          this.at = Math.max(0, Math.min(this.path.length, this.at));
          // Update quality from ext
          this.accuracy = ext.accuracy;
          this.gpsQuality = ext.quality;
          this.gpsStale = ext.stale;
        } else {
          // Without a recent fix, stop claiming the last GPS speed is current.
          this.gpsStale = true;
          this.gpsQuality = "sem sinal";
          this.speed = 0;
        }
      }
      const prompt =
        this.offCount >= 2
          ? null
          : this.guidance.update({
              at: this.at,
              speed: this.speed,
              accuracy: this.accuracy,
              lanes: spanAt(this.route.spans, this.at)?.lanes ?? 1,
              lead: this.lead,
            });
      if (prompt) this.hooks.onPrompt(prompt);
      if (!this.realPos && this.path.length - this.at < (this.mode === "gps" ? 18 : 2)) {
        this.status = "arrived";
        this.speed = 0;
        this.hooks.onPrompt({ text: "Você chegou ao seu destino.", stage: 0, priority: "guide" });
        this.publish();
      }
    }
    const [routeLng, routeLat] = this.path.at(this.at);
    const [lng, lat] = this.realPos ?? [routeLng, routeLat];
    const target = this.realPos && this.realHeading !== null ? this.realHeading : this.path.headingAt(this.at, 5);
    const turn = angleDiff(this.pose.heading, target);
    this.pose = {
      lng,
      lat,
      at: this.at,
      speed: this.speed,
      heading: (this.pose.heading + turn * Math.min(1, dt * 5.5 * Math.max(1, this.rate * 0.6)) + 360) % 360,
    };
    if (now - this.lastPublish > 120) this.publish();
  }

  private publish() {
    this.lastPublish = performance.now();
    const n = this.guidance.next();
    const spans = this.route.spans;
    // Distância oficial do motor de rotas (a linha desenhada corta curvas).
    const scale = this.path.length > 0 ? this.route.distance / this.path.length : 1;
    const remainingM = Math.max(0, (this.path.length - this.at) * (scale > 0.8 && scale < 1.25 ? scale : 1));
    let remainingS = this.route.duration * (remainingM / (this.path.length || 1));
    const span = spanAt(spans, this.at);
    if (spans && span) {
      const i = spans.indexOf(span);
      const startT = i ? spans[i - 1].t : 0;
      const f = (this.at - span.from) / (span.to - span.from || 1);
      remainingS = spans[spans.length - 1].t - (startT + (span.t - startT) * Math.max(0, Math.min(1, f)));
    }
    const pending = this.route.incidents.reduce((s, i) => s + ((i.at ?? 0) > this.at ? i.delayS : 0), 0);
    const horizon = this.at + Math.max(200, this.speed * 12);
    const c = this.route.curves.find((x) => x.end > this.at && x.at < horizon && x.dangerous);
    this.hooks.onState({
      mode: this.mode,
      status: this.status,
      paused: this.paused,
      rate: this.rate,
      at: this.at,
      // GPS real leva a correção de +30 km/h; simulação mostra a velocidade da rota.
      speedKmh: this.mode === "gps" ? calibratedSpeedKmh(this.speed * 3.6, this.speedCorrectionKmh) : Math.round(this.speed * 3.6),
      accuracy: Math.round(this.accuracy),
      weakSignal: this.mode === "gps" && this.status === "active" && (this.gpsQuality === "fraca" || this.gpsQuality === "sem sinal" || this.accuracy > 32),
      offRoute: this.offCount >= 3,
      remainingM,
      remainingS: Math.max(0, remainingS + pending),
      eta: Date.now() + Math.max(0, remainingS + pending) * 1000,
      next: n ? { step: n.step, then: n.then, distance: Math.max(0, n.step.at - this.at) } : null,
      stage: this.guidance.currentStage(),
      span,
      curve: c ? { ...c, in: Math.max(0, c.at - this.at) } : null,
      gpsQuality: this.gpsQuality,
      gpsStale: this.gpsStale,
      gpsError: this.gpsError,
    });
  }
}

/** Fala em português. Uma instrução nova sempre substitui a anterior. */
export class Voice {
  enabled = true;
  recordings = new Map<string, string>();
  userVoiceOnly = false;
  private voice: SpeechSynthesisVoice | null = null;
  private selectedName = "";
  constructor() {
    if (!this.supported) return;
    this.refresh();
    speechSynthesis.addEventListener?.("voiceschanged", () => this.refresh());
  }
  listVoices() {
    if (!this.supported) return [];
    // Voz masculina jovem e amigável primeiro (pedido do Felipe).
    const male = /ricardo|daniel|felipe|thiago|lucas|rafael|bruno|gabriel|pedro|joao|male|homem|masculin/i;
    const female = /maria|ana|francisca|luciana|fernanda|camila|vitoria|female|mulher|feminin/i;
    const score = (v: SpeechSynthesisVoice) =>
      (male.test(v.name) ? 0 : female.test(v.name) ? 2 : 1) + (v.lang.toLowerCase().replace("_", "-") === "pt-br" ? 0 : 0.5);
    return speechSynthesis.getVoices()
      .filter((v) => v.lang.toLowerCase().startsWith("pt"))
      .sort((a, b) => score(a) - score(b));
  }
  select(name: string) {
    this.selectedName = name;
    this.refresh();
  }
  private refresh() {
    const all = this.listVoices();
    this.voice = (this.selectedName ? all.find((v) => v.name === this.selectedName) : null)
      ?? all[0] ?? null;
  }
  get supported() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }
  private utterance: SpeechSynthesisUtterance | null = null;
  private lastSpoken = "";
  private lastSpokenAt = 0;
  say(text: string, priority: "guide" | "info" = "guide", force = false) {
    if (!this.enabled && !force) return;
    // Não repete a mesma frase em sequência curta.
    const now = Date.now();
    if (text === this.lastSpoken && now - this.lastSpokenAt < 4000) return;
    this.lastSpoken = text;
    this.lastSpokenAt = now;
    // Voz do usuário predominante quando há gravação da frase.
    // Sem gravação (ou sem nenhuma frase gravada), a narradora fala:
    // o motorista nunca fica sem voz.
    if (this.recordings.size && playUserVoice(text, this.recordings)) return;
    if (!this.supported) return;
    this.refresh();
    // Nenhum alerta cancela o outro: radar, curva e manobra entram na fila
    // e todos são falados (revisão de alertas de voz, 2027-01-01).
    void priority;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "pt-BR";
    if (this.voice) u.voice = this.voice;
    u.rate = 1.03;
    u.volume = 1;
    this.utterance = u;
    speechSynthesis.resume();
    speechSynthesis.speak(u);
  }
  stop() {
    if (this.supported) speechSynthesis.cancel();
  }
}
