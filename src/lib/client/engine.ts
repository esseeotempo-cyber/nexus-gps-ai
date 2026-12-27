import { angleDiff, Path, spanAt } from "@/lib/geo";
import { Guidance, type Prompt, type Stage } from "@/lib/guidance";
import type { Curve, LngLat, RoadSpan, RouteOption, Step } from "@/lib/types";
import { GpsFuser, type FusionResult } from "./gpsFusion";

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
  private status: NavState["status"];
  private offCount = 0;
  private rerouting = false;
  private lastFix = 0;
  /** Último callback recebido do provedor de localização, mesmo se a precisão for insuficiente. */
  private lastGpsCallbackAt = 0;
  private fixAt = 0;
  private fuser = new GpsFuser();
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
    private readonly speedCalibration: { factor: number; offsetKmh: number } = { factor: 1, offsetKmh: 0 },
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
    this.fuser = prev.fuser; // keep fusion state for continuity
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
    this.lastGpsCallbackAt = 0;
    this.watch = navigator.geolocation.watchPosition(
      (p) => {
        this.lastGpsCallbackAt = performance.now();
        this.onFix(p);
      },
      (e) =>
        this.reportGpsError(
          e.code === e.PERMISSION_DENIED
            ? "Localização bloqueada. Libere o acesso nas configurações do navegador para navegar com GPS."
            : e.code === 2
              ? "Sinal de GPS fraco. Vá para área aberta e ative alta precisão."
              : "Sinal de GPS indisponível. Tentando de novo.",
        ),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
    this.startListeningHeading();
    // Fallback sob demanda: evita consultas concorrentes enquanto watchPosition está entregando fixes.
    this.pollTimer = setTimeout(this.pollGps, 10000);
  }

  private pollGps = () => {
    if (this.status === "arrived" || this.watch === null) return;
    // watchPosition é a fonte contínua. Só consultar getCurrentPosition se ela estiver silenciosa.
    if (performance.now() - this.lastGpsCallbackAt < 6000) {
      this.pollTimer = setTimeout(this.pollGps, 10000);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        this.lastGpsCallbackAt = performance.now();
        this.onFix(p);
      },
      (e) => {
        // Uma falha pontual do fallback não deve derrubar um watchPosition que voltou a responder.
        if (performance.now() - this.lastGpsCallbackAt > 12000 && (e.code === e.PERMISSION_DENIED || !this.gpsError)) {
          this.reportGpsError(
            e.code === e.PERMISSION_DENIED
              ? "Localização bloqueada. Libere o acesso nas configurações do navegador para navegar com GPS."
              : e.code === 2
                ? "O GPS ainda não encontrou sua posição. Vá para um local aberto e tente novamente."
                : "O GPS demorou para responder. Confira a localização do aparelho e tente novamente.",
          );
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 },
    );
    this.pollTimer = setTimeout(this.pollGps, 10000);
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
    let snap = this.path.snap(here, Math.max(0, this.at - 90), this.at + 650);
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
    if (dt > 0 && dt < 4) {
      const distDelta = Math.max(0, snap.at - this.fixAt);
      const posSpeed = distDelta / dt;
      // If fused speed diverges wildly from pos speed and accuracy poor, blend
      if (Math.abs(nextSpeed - posSpeed) > 5 && fused.accuracy > 20) {
        nextSpeed = nextSpeed * 0.35 + posSpeed * 0.65;
      }
      this.account(dt, this.speed, nextSpeed, distDelta);
    }
    nextSpeed = Math.min(70, Math.max(0, nextSpeed));
    this.speed = nextSpeed;
    this.lastFix = now;
    this.fixAt = snap.at;

    // Snap-lock: when GPS is imprecise, stay on route geometry, not raw
    // This is the key to "imprecise" fix: never show raw off-road jitter
    if (snap.offset < 45) {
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
    s.meters += meters;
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
        // GPS mode: extrapolate between fixes using fuser
        if (now - this.lastFix < 3500) {
          const ext = this.fuser.extrapolate(now, this.path.headingAt(this.at, 8));
          // Dead reckon a bit
          if (!ext.stale) {
            const goal = this.fixAt + ext.speed * Math.min(2.5, (now - this.lastFix) / 1000);
            // Smooth chase, not instant
            this.at += (goal - this.at) * Math.min(1, dt * 2.2);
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
      if (this.path.length - this.at < (this.mode === "gps" ? 18 : 2)) {
        this.status = "arrived";
        this.speed = 0;
        this.hooks.onPrompt({ text: "Você chegou ao seu destino.", stage: 0, priority: "guide" });
        this.publish();
      }
    }
    const [lng, lat] = this.path.at(this.at);
    const target = this.path.headingAt(this.at, 5);
    const turn = angleDiff(this.pose.heading, target);
    this.pose = {
      lng,
      lat,
      at: this.at,
      speed: this.speed,
      heading: (this.pose.heading + turn * Math.min(1, dt * 3.5 * Math.max(1, this.rate * 0.6)) + 360) % 360,
    };
    if (now - this.lastPublish > 180) this.publish();
  }

  private publish() {
    this.lastPublish = performance.now();
    const n = this.guidance.next();
    const spans = this.route.spans;
    const remainingM = Math.max(0, this.path.length - this.at);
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
      speedKmh: this.mode === "gps" && this.speed > 0.15
        ? Math.max(0, Math.round(this.speed * 3.6 * this.speedCalibration.factor + this.speedCalibration.offsetKmh))
        : Math.round(this.speed * 3.6),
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
  private voice: SpeechSynthesisVoice | null = null;
  private selectedName = "";
  constructor() {
    if (!this.supported) return;
    this.refresh();
    speechSynthesis.addEventListener?.("voiceschanged", () => this.refresh());
  }
  listVoices() {
    return this.supported ? speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("pt")) : [];
  }
  select(name: string) {
    this.selectedName = name;
    this.refresh();
  }
  private refresh() {
    const all = this.listVoices();
    this.voice = (this.selectedName ? all.find((v) => v.name === this.selectedName) : null)
      ?? all.find((v) => v.lang.toLowerCase().replace("_", "-") === "pt-br")
      ?? all[0] ?? null;
  }
  get supported() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }
  say(text: string, priority: "guide" | "info" = "guide") {
    if (!this.enabled || !this.supported) return;
    if (priority === "info" && speechSynthesis.speaking) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "pt-BR";
    if (this.voice) u.voice = this.voice;
    u.rate = 1.03;
    speechSynthesis.speak(u);
  }
  stop() {
    if (this.supported) speechSynthesis.cancel();
  }
}
