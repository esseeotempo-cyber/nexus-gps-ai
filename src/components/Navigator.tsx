"use client";

import { AlertTriangle, Building2, Camera, CarFront, Crosshair, Eye, Map as MapIcon, Maximize, MessageCircle, MoreHorizontal, Mic, Minimize, Mountain, Save, Share2, Volume2, VolumeX, WifiOff } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "@/lib/client/api";
import { NavEngine, Voice, type Mode, type NavState } from "@/lib/client/engine";
import { GpsFuser } from "@/lib/client/gpsFusion";
import { addDriveMeters } from "@/lib/client/odometer";
import { calibratedSpeedKmh } from "@/lib/client/speedCalibration";
import type { Camera as CameraMode } from "@/lib/client/world";
import { encodePolyline, Path } from "@/lib/geo";
import { fmtDistance, fmtDuration, fmtTime, INCIDENT_LABELS } from "@/lib/format";
import { buildFusionSources } from "./FusionBadge";
import { collectRadarAlertEvents } from "@/lib/client/radarAlerts";
import { offlineRoute } from "@/lib/client/offlineRouter";
import { loadRecordings } from "@/lib/client/userVoice";
import { clearSavedRoute, deleteSavedRouteFromList, downloadRouteTiles, loadSavedRoute, loadSavedRoutes, saveRouteOffline, saveRouteToList, type SavedRoute, type SavedRouteEntry } from "@/lib/client/savedRoute";
import GpsStatus from "./GpsStatus";
import { roadName } from "@/lib/guidance";
import { DEFAULT_SETTINGS, normalizeSettings, PROFILES, VIEW_MODES, type Settings, type ViewMode } from "@/lib/settings";
import type { CopilotAction, CopilotControl, Incident, IncidentType, LngLat, PlaceHit, Poi, PoiCategory, RouteOption, RoutesResponse, SpeedCamera, TrafficStatus } from "@/lib/types";
import { TrailRecorder, calculateTrailStats, createGpx, parseGpx, readWaypoints, saveWaypoint, deleteWaypoint, requestCompassPermission, compassReading, saveTrack, listTracks, getTrack, type TrailStats, type TrailWaypoint, type TrackSummary, type LoggerProfileName } from "@/lib/trailmate";
import AppNav from "./AppNav";
import CopilotPanel, { type Message } from "./CopilotPanel";
import CurveHelp from "./CurveHelp";
import Dialog from "./Dialog";
import { ManeuverCard, RadarNotice, RoadNotice, RouteRadar, SimulationBar, Speed, TripBar } from "./NavHud";
import RoutePlanner, { type SavedPlace } from "./RoutePlanner";
import StreetPanel, { type StreetTarget } from "./StreetPanel";
import WeatherAdvice from "./WeatherAdvice";

const MapCanvas = dynamic(() => import("./MapCanvas"), { ssr: false });
const DriverView = dynamic(() => import("./DriverView"), { ssr: false });

const START: PlaceHit = { id: "default", name: "Centro, Florianópolis", detail: "Ponto de partida padrão", lat: -27.5949, lng: -48.5482 };
const STORE = "nexus-settings";
const NO_ROUTES: RouteOption[] = [];
const NO_INCIDENTS: Incident[] = [];

export type InitialTrip = {
  origin: PlaceHit | null;
  destination: PlaceHit | null;
  avoidTolls: boolean;
  avoidHighways: boolean;
};

export default function Navigator({
  user,
  saved,
  learnedLead,
  initial,
}: {
  user: { name: string; settings: Settings } | null;
  saved: SavedPlace[];
  /** Antecedência aprendida com as viagens gravadas. */
  learnedLead: number;
  initial: InitialTrip;
}) {
  const [settings, setSettings] = useState<Settings>(() => ({
    ...(user?.settings ?? DEFAULT_SETTINGS),
    ...(initial.avoidTolls ? { avoidTolls: true } : {}),
    ...(initial.avoidHighways ? { avoidHighways: true } : {}),
  }));
  const [origin, setOrigin] = useState<PlaceHit>(initial.origin ?? START);
  const [destination, setDestination] = useState<PlaceHit | null>(initial.destination);
  const [stops, setStops] = useState<PlaceHit[]>([]);
  const [result, setResult] = useState<RoutesResponse | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const [pois, setPois] = useState<Poi[]>([]);
  const [poiCategory, setPoiCategory] = useState<PoiCategory | null>(null);
  const [poiLoading, setPoiLoading] = useState(false);
  const [nearby, setNearby] = useState<Incident[]>([]);
  const [route, setRoute] = useState<RouteOption | null>(null);
  const [routeKey, setRouteKey] = useState(0);
  const [nav, setNav] = useState<NavState | null>(null);
  const [speedCameras, setSpeedCameras] = useState<SpeedCamera[] | null>(null);
  const [liveIncidents, setLiveIncidents] = useState<Incident[] | null>(null);
  const [liveTraffic, setLiveTraffic] = useState<TrafficStatus | null>(null);
  const [voiceOptions, setVoiceOptions] = useState<{ name: string; lang: string }[]>([]);
  const radarAlerts = useRef(new Set<string>());
  const trailRecorder = useRef(new TrailRecorder("car"));
  const trailRecordingRef = useRef(false);
  const lastTrailStatsAt = useRef(0);
  const [trailRecording, setTrailRecording] = useState(false);
  const [trailProfile, setTrailProfile] = useState<LoggerProfileName>("car");
  const [trailStats, setTrailStats] = useState<TrailStats | null>(null);
  const [trailItems, setTrailItems] = useState<TrackSummary[]>([]);
  const [trailWaypoints, setTrailWaypoints] = useState<TrailWaypoint[]>([]);
  const [compassHeading, setCompassHeading] = useState<number | null>(null);
  const [compassEnabled, setCompassEnabled] = useState(false);
  const [follow, setFollow] = useState(true);
  const [camera, setCamera] = useState<CameraMode>("chase");
  const [copilot, setCopilot] = useState(false);
  const [museAssumes, setMuseAssumes] = useState(() => typeof window !== "undefined" && window.localStorage.getItem("nexus-muse-assume") === "1");
  const [museCommand, setMuseCommand] = useState("");
  const [museField, setMuseField] = useState("");
  // Navegando, a barra da Muse recolhe para um botão redondo e não cobre o mapa.
  const [museBarOpen, setMuseBarOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [street, setStreet] = useState(false);
  const [dialog, setDialog] = useState<"report" | "share" | null>(null);
  const [toast, setToast] = useState("");
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [savedRoute, setSavedRoute] = useState<SavedRoute | null>(null);
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteEntry[]>([]);
  const [resumeDismissed, setResumeDismissed] = useState(false);
  const [savingRoute, setSavingRoute] = useState(false);
  // Navegação sem rota (modo livre): segue o GPS sem destino.
  const [freePos, setFreePos] = useState<{ lng: number; lat: number; heading: number; speedKmh: number; accuracy?: number } | null>(null);
  // Planejar ligando pontos no mapa: null = desligado; lista = pontos tocados.
  const [planPoints, setPlanPoints] = useState<PlaceHit[] | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [dockOpen, setDockOpen] = useState(false);
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen().catch(() => setToast("Tela inteira não disponível neste navegador."));
  }, []);
  const freeWatch = useRef<number | null>(null);
  const freeFuser = useRef(new GpsFuser());
  const freeLastStamp = useRef(0);
  const freeCheckAt = useRef(0);
  const freeRadarSeen = useRef(new Set<string>());
  const [tileProgress, setTileProgress] = useState<{ done: number; total: number } | null>(null);
  const savingRouteRef = useRef(false);
  const offlineRerouteNoticeAt = useRef(0);

  const engine = useRef<NavEngine | null>(null);
  const settingsRef = useRef(settings);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  const navRef = useRef<NavState | null>(null);
  const voice = useRef<Voice | null>(null);
  const request = useRef(0);
  const skipFetch = useRef(false);
  const rerouteRef = useRef<(p: LngLat) => Promise<boolean>>(async () => false);
  // Nova rota só com autorização do motorista; sem autorizar, segue a atual até o final.
  const [pendingReroute, setPendingReroute] = useState<LngLat | null>(null);
  const [currentCity, setCurrentCity] = useState("");
  const freePosRef = useRef<typeof freePos>(null);
  useEffect(() => { freePosRef.current = freePos; }, [freePos]);
  const rerouteDeclinedUntil = useRef(0);
  const navigating = nav !== null && route !== null;
  const lead = settings.adaptive ? Math.min(1.6, settings.lead * learnedLead) : settings.lead;

  const notify = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  /* --------------------------- Rota salva / offline --------------------------- */

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      if (engine.current) notify("Internet de volta — trânsito atualizando de novo.");
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [notify]);

  useEffect(() => {
    let alive = true;
    void loadSavedRoute().then((saved) => {
      if (alive && saved) setSavedRoute(saved);
    });
    void loadRecordings().then((map) => { if (voice.current) voice.current.recordings = map; }).catch(() => {});
    void loadSavedRoutes().then((list) => {
      if (alive) setSavedRoutes(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  /* ------------------------------- Preferências ------------------------------ */

  useEffect(() => {
    voice.current = new Voice();
    const loadVoices = () => setVoiceOptions(voice.current?.listVoices().map((v) => ({ name: v.name, lang: v.lang })) ?? []);
    loadVoices();
    if (typeof window !== "undefined" && "speechSynthesis" in window) speechSynthesis.addEventListener("voiceschanged", loadVoices);
    if (user) return;
    // Visitantes guardam as preferências no próprio aparelho.
    try {
      const stored = localStorage.getItem(STORE);
      if (stored) queueMicrotask(() => setSettings((s) => ({ ...normalizeSettings(JSON.parse(stored)), ...(initial.avoidTolls ? { avoidTolls: true } : {}), avoidHighways: s.avoidHighways })));
    } catch {
      /* armazenamento bloqueado: segue com os padrões */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (voice.current) voice.current.enabled = settings.voice;
    if (!settings.voice) voice.current?.stop();
  }, [settings.voice]);
  useEffect(() => { voice.current?.select(settings.voiceName); }, [settings.voiceName]);
  useEffect(() => { radarAlerts.current.clear(); }, [routeKey]);
  useEffect(() => {
    let active = true;
    void listTracks().then((items) => { if (active) setTrailItems(items); }).catch(() => {});
    void Promise.resolve().then(() => {
      if (!active) return;
      try { setTrailWaypoints(readWaypoints(window.localStorage)); } catch { /* armazenamento indisponível */ }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!compassEnabled) return;
    const onOrientation = (event: DeviceOrientationEvent) => {
      const reading = compassReading(event);
      if (reading) setCompassHeading(reading.headingDegrees);
    };
    window.addEventListener("deviceorientation", onOrientation, true);
    return () => window.removeEventListener("deviceorientation", onOrientation, true);
  }, [compassEnabled]);

  // Alertas de radar usam a posição atual do motor, inclusive a posição simulada.
  useEffect(() => {
    if (!navigating || !nav) return;
    for (const event of collectRadarAlertEvents(nav, speedCameras ?? [], radarAlerts.current)) {
      voice.current?.say(event.message, event.priority, true);
      setToast(event.message);
      try { navigator.vibrate?.(200); } catch { /* sem vibracao */ }
      try {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.35);
        osc.onended = () => void ctx.close();
      } catch { /* sem bip, a voz e o aviso visual bastam */ }
    }
  }, [navigating, nav, speedCameras]);
  useEffect(() => engine.current?.setLead(lead), [lead, routeKey]);
  // Cidade onde estamos, mostrada no mapa (atualiza ao andar).
  useEffect(() => {
    let alive = true;
    const update = async () => {
      const pose = engine.current?.pose;
      const point = freePosRef.current ?? (pose ? { lng: pose.lng, lat: pose.lat } : null);
      if (!point || !navigator.onLine) return;
      try {
        const hit = await api<{ name?: string; detail?: string } | null>(`/api/reverse?lat=${point.lat}&lng=${point.lng}`);
        const parts = (hit?.detail ?? "").split(",").map((x) => x.trim()).filter(Boolean);
        const city = parts.length >= 3 ? parts[parts.length - 3] : (hit?.name ?? "");
        if (alive && city) setCurrentCity(city);
      } catch { /* mantém a última cidade */ }
    };
    void update();
    const t = setInterval(() => void update(), 30000);
    return () => { alive = false; clearInterval(t); };
  }, [navigating]);
  // Insistir no retorno: enquanto estiver fora da rota seguindo a atual,
  // repete o chamado de volta a cada 30 segundos.
  const lastReturnInsist = useRef(0);
  useEffect(() => {
    if (!navigating || !nav?.offRoute || pendingReroute) return;
    if (Date.now() - lastReturnInsist.current < 30000) return;
    lastReturnInsist.current = Date.now();
    voice.current?.say("Volte para a rota. Siga o caminho destacado até o final.", "guide");
  }, [navigating, nav, pendingReroute]);
  // Alerta de ponto de risco: curva perigosa ou acidente/perigo à frente na rota.
  const riskSeen = useRef(new Set<string>());
  const [riskAlert, setRiskAlert] = useState("");
  useEffect(() => { riskSeen.current.clear(); }, [routeKey]);
  useEffect(() => {
    if (!navigating || !nav) return;
    const incidents = [...(route?.incidents ?? []), ...(liveIncidents ?? [])].filter(
      (i) => (i.type === "acidente" || i.type === "perigo") && i.at !== undefined && i.at - nav.at > 0 && i.at - nav.at < 700,
    );
    const dangerCurve = nav.curve?.dangerous && nav.curve.in < 500 ? nav.curve : null;
    const key = incidents[0] ? `inc-${incidents[0].id}` : dangerCurve ? `curva-${Math.round(dangerCurve.at)}` : "";
    if (!key || riskSeen.current.has(key)) return;
    riskSeen.current.add(key);
    const text = incidents[0]
      ? `⚠ Ponto de risco à frente: ${INCIDENT_LABELS[incidents[0].type].toLowerCase()} a ${Math.round((incidents[0].at ?? nav.at) - nav.at)} metros. Reduza e redobre a atenção.`
      : `⚠ Curva perigosa a ${Math.round(dangerCurve!.in)} metros. Reduza para ${dangerCurve!.advisory} por hora.`;
    setRiskAlert(text);
    voice.current?.say(text.replace("⚠ ", ""), "guide");
    // Sem cleanup: o efeito roda a cada posição e cancelaria o sumiço.
    setTimeout(() => setRiskAlert(""), 9000);
  }, [navigating, nav, route, liveIncidents]);
  useEffect(() => engine.current?.setSpeedCorrection(settings.speedCorrectionKmh), [settings.speedCorrectionKmh, routeKey]);
  useEffect(() => {
    const reload = () => {
      if (!voice.current) return;
      voice.current.userVoiceOnly = settings.userVoiceDefault;
      if (settings.userVoiceDefault) void loadRecordings().then((m) => { if (voice.current) voice.current.recordings = m; }).catch(() => {});
      else voice.current.recordings = new Map();
    };
    reload();
    window.addEventListener("nexus-voice-updated", reload);
    return () => window.removeEventListener("nexus-voice-updated", reload);
  }, [settings.userVoiceDefault]);
  // Trânsito parado à frente: avisa e oferece desvio curto de retomada.
  const [detourDismissed, setDetourDismissed] = useState("");
  const [backInfo, setBackInfo] = useState<{ arrow: string; dist: number } | null>(null);
  useEffect(() => {
    if (!navigating || online || !nav?.offRoute || !route) return;
    const pose = engine.current?.pose;
    if (!pose) return;
    let best = route.coords[0];
    let bestD = Infinity;
    for (const c of route.coords) {
      const d = Math.hypot((c[0] - pose.lng) * 111320, (c[1] - pose.lat) * 110540);
      if (d < bestD) { bestD = d; best = c; }
    }
    const bearing = (Math.atan2(best[0] - pose.lng, best[1] - pose.lat) * 180) / Math.PI;
    const rel = ((bearing - pose.heading + 540) % 360) - 180;
    setBackInfo({ arrow: Math.abs(rel) < 30 ? "⬆" : rel > 0 ? "➡" : "⬅", dist: Math.round(bestD) });
  }, [navigating, online, nav, route]);
  const detourSeen = useRef(new Set<string>());
  useEffect(() => { detourSeen.current.clear(); }, [routeKey]);
  const stoppedAhead = navigating && nav
    ? [...(route?.incidents ?? []), ...(liveIncidents ?? [])]
        .filter((i) => (i.type === "congestionamento" || i.type === "interdicao") && (i.severity >= 2 || i.delayS > 180) && i.at !== undefined && i.at - nav.at > 200 && i.at - nav.at < 2500)
        .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0]
    : undefined;
  const detour = useMemo(
    () =>
      stoppedAhead && stoppedAhead.id !== detourDismissed && nav
        ? { id: stoppedAhead.id, at: stoppedAhead.at ?? nav.at, dist: Math.round((stoppedAhead.at ?? nav.at) - nav.at) }
        : null,
    [stoppedAhead, detourDismissed, nav],
  );
  useEffect(() => {
    if (!stoppedAhead || !nav || detourSeen.current.has(stoppedAhead.id)) return;
    detourSeen.current.add(stoppedAhead.id);
    voice.current?.say(`Atenção, trânsito parado a ${Math.round((stoppedAhead.at ?? nav.at) - nav.at)} metros. Posso desviar por um trajeto curto e retomar a rota depois do congestionamento.`, "guide");
  }, [stoppedAhead, nav]);
  const update = useCallback(
    (patch: Partial<Settings>) => {
      setSettings((s) => {
        const next = { ...s, ...patch };
        if (!user)
          try {
            localStorage.setItem(STORE, JSON.stringify(next));
          } catch {
            /* sem armazenamento */
          }
        return next;
      });
      if (user) api("/api/me", { method: "PATCH", body: { settings: patch } }).catch(() => notify("Não foi possível salvar a preferência."));
    },
    [user, notify],
  );

  /* ---------------------------------- Rotas --------------------------------- */

  const applyResult = useCallback((r: RoutesResponse) => {
    setResult(r);
    setActiveId(r.routes[0]?.id ?? null);
    setPois([]);
    setPoiCategory(null);
  }, []);

  const plan = useCallback(async () => {
    if (!destination) return;
    const id = ++request.current;
    setLoading(true);
    setError("");
    try {
      const r = await api<RoutesResponse>("/api/routes", {
        body: {
          points: [origin, ...stops, destination].map((p) => [p.lng, p.lat]),
          avoidTolls: settings.avoidTolls,
          avoidHighways: settings.avoidHighways, avoidUnpaved: settings.avoidUnpaved,
          profile: settings.profile,
        },
      });
      if (id === request.current) applyResult(r);
    } catch (err) {
      if (id === request.current) {
        setResult(null);
        setError(errorText(err));
      }
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [origin, stops, destination, settings.avoidTolls, settings.avoidHighways, settings.avoidUnpaved, settings.profile, applyResult]);

  useEffect(() => {
    if (skipFetch.current) {
      skipFetch.current = false;
      return;
    }
    if (engine.current) return;
    const t = setTimeout(plan, 0);
    return () => clearTimeout(t);
  }, [plan]);

  const clear = useCallback(() => {
    request.current++;
    setDestination(null);
    setStops([]);
    setResult(null);
    setActiveId(null);
    setError("");
    setLoading(false);
    setPois([]);
    setPoiCategory(null);
  }, []);

  // Alertas em torno do ponto de partida enquanto não há rota.
  useEffect(() => {
    if (navigating) return;
    let alive = true;
    const load = () => {
      if (!navigator.onLine) return;
      api<{ items: Incident[]; traffic: TrafficStatus }>(`/api/incidents?lat=${origin.lat}&lng=${origin.lng}`)
        .then((r) => alive && setNearby(r.items))
        .catch(() => {});
    };
    void load();
    const t = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [origin.lat, origin.lng, navigating]);


  // Trânsito durante a navegação: antes os incidentes só vinham no cálculo
  // inicial da rota e nunca eram atualizados dirigindo. Agora consulta as
  // fontes a cada 75 s em torno da posição atual e funde com a rota.
  useEffect(() => {
    if (!navigating || !route) return;
    let alive = true;
    const path = new Path(route.coords);
    const load = () => {
      if (!navigator.onLine) return; // sem rede: segue pela rota salva, sem apagar nada
      const pose = engine.current?.pose;
      if (!pose) return;
      api<{ items: Incident[]; traffic: TrafficStatus }>(`/api/incidents?lat=${pose.lat}&lng=${pose.lng}`)
        .then((r) => {
          if (!alive) return;
          setLiveTraffic(r.traffic);
          const onRoute = r.items
            .map((item): Incident | null => {
              const snapped = path.snap([item.lng, item.lat]);
              return snapped.offset <= 140 ? { ...item, at: snapped.at } : null;
            })
            .filter((item): item is Incident => item !== null);
          setLiveIncidents(onRoute);
        })
        .catch(() => {});
    };
    const first = setTimeout(load, 4000);
    const t = setInterval(load, 75000);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(t);
    };
  }, [navigating, route, online]);

  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) {
      notify("Este dispositivo não oferece localização.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (p) => {
        const { latitude: lat, longitude: lng } = p.coords;
        setOrigin({ id: "gps", name: "Minha localização", detail: "", lat, lng });
        setLocating(false);
      },
      (e) => {
        setLocating(false);
        notify(e.code === e.PERMISSION_DENIED ? "Localização bloqueada. Libere o acesso no navegador ou digite a origem." : "Não consegui obter sua localização.");
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  }, [notify]);

  const savedRoutesRef = useRef<SavedRouteEntry[]>([]);
  useEffect(() => { savedRoutesRef.current = savedRoutes; }, [savedRoutes]);
  const planPointsRef = useRef<PlaceHit[] | null>(null);
  useEffect(() => { planPointsRef.current = planPoints; }, [planPoints]);
  const pickPoint = useCallback(async (p: LngLat) => {
    const fallback: PlaceHit = { id: `ponto-${p.join()}-${Date.now()}`, name: "Ponto no mapa", detail: "", lng: p[0], lat: p[1] };
    if (planPointsRef.current) {
      if (planPointsRef.current.length >= 8) return notify("Máximo de 8 pontos ligados.");
      setPlanPoints((pts) => (pts ? [...pts, fallback] : pts));
      try {
        const hit = await api<PlaceHit | null>(`/api/reverse?lat=${p[1]}&lng=${p[0]}`);
        if (hit) setPlanPoints((pts) => pts?.map((x) => (x.id === fallback.id ? { ...fallback, name: hit.name } : x)) ?? pts);
      } catch { /* nome genérico basta */ }
      return;
    }
    setDestination(fallback);
    try {
      const hit = await api<PlaceHit | null>(`/api/reverse?lat=${p[1]}&lng=${p[0]}`);
      // Mantém o ponto tocado; só o nome vem do endereço.
      if (hit) setDestination((d) => (d === fallback ? { ...fallback, name: hit.name } : d));
    } catch {
      /* o nome genérico basta */
    }
  }, [notify]);
  const pendingAutoSave = useRef(false);
  const citiesRoute = useCallback(async (names: string[], save: boolean) => {
    const hits: PlaceHit[] = [];
    for (const name of names) {
      try {
        const found = await api<PlaceHit[]>(`/api/geocode?q=${encodeURIComponent(name)}&lat=${origin.lat}&lng=${origin.lng}`);
        if (found[0]) hits.push({ ...found[0], name: found[0].name || name });
      } catch { /* cidade nao encontrada: avisa abaixo */ }
    }
    if (hits.length < 2) { notify("Não encontrei essas cidades. Confira os nomes e tente de novo."); return; }
    pendingAutoSave.current = save;
    setOrigin(hits[0]);
    setStops(hits.slice(1, -1).slice(0, 6));
    setDestination(hits[hits.length - 1]);
    notify(`Rota por ${hits.map((h) => h.name).join(" → ")}${save ? " — salvando para navegar sem internet" : ""}.`);
  }, [origin, notify]);
  const generateFromPoints = useCallback(() => {
    const pts = planPointsRef.current;
    if (!pts || pts.length < 2) return notify("Toque em pelo menos 2 pontos no mapa.");
    setOrigin(pts[0]);
    setStops(pts.slice(1, -1));
    setDestination(pts[pts.length - 1]);
    setPlanPoints(null);
    notify(`Rota gerada ligando ${pts.length} pontos.`);
  }, [notify]);

  const active = result?.routes.find((r) => r.id === activeId) ?? null;

  /**
   * Salva a rota completa no aparelho (IndexedDB) e baixa os tiles do mapa ao
   * longo dela, para continuar navegando sem internet. Radares vão junto.
   */
  const saveCurrentRoute = useCallback(
    async (
      r: RouteOption,
      opts?: { origin?: PlaceHit; destination?: PlaceHit; stops?: PlaceHit[]; cameras?: SpeedCamera[]; quiet?: boolean },
    ): Promise<boolean> => {
      const dest = opts?.destination ?? destination;
      if (!dest) {
        if (!opts?.quiet) notify("Trace uma rota primeiro para salvar no celular.");
        return false;
      }
      if (savingRouteRef.current) return false;
      savingRouteRef.current = true;
      setSavingRoute(true);
      try {
        let cameras = opts?.cameras ?? speedCameras ?? [];
        if (!cameras.length && navigator.onLine) {
          const coords =
            r.coords.length > 12000
              ? r.coords.filter((_, i) => i % Math.ceil(r.coords.length / 12000) === 0)
              : r.coords;
          cameras = await api<SpeedCamera[]>("/api/speed-cameras", { body: { coords } }).catch(() => []);
          if (cameras.length) setSpeedCameras(cameras);
        }
        const saved: SavedRoute = {
          version: 1,
          savedAt: new Date().toISOString(),
          origin: opts?.origin ?? origin,
          destination: dest,
          stops: opts?.stops ?? stops,
          route: r,
          speedCameras: cameras,
          settings: {
            avoidTolls: settings.avoidTolls,
            avoidHighways: settings.avoidHighways, avoidUnpaved: settings.avoidUnpaved,
            profile: settings.profile,
            view: settings.view,
            voice: settings.voice,
          },
        };
        await saveRouteOffline(saved);
        setSavedRoute(saved);
        setSavedRoutes(await saveRouteToList(saved).catch(() => savedRoutesRef.current));
        setResumeDismissed(false);
        if (!opts?.quiet) notify("Rota salva no celular — dá para navegar sem internet.");
        if (navigator.onLine) {
          setTileProgress({ done: 0, total: 1 });
          try {
            const tiles = await downloadRouteTiles(r.coords, (done, total) => setTileProgress({ done, total }));
            if (!opts?.quiet)
              notify(
                tiles.failed
                  ? `Rota salva no celular. Mapa da rota baixado em parte (${tiles.downloaded}/${tiles.total} blocos).`
                  : "Rota salva no celular — mapa da rota baixado para usar sem internet.",
              );
          } catch {
            if (!opts?.quiet) notify("Rota salva no celular, mas o mapa da rota não baixou agora.");
          } finally {
            setTileProgress(null);
          }
        }
        return true;
      } catch {
        if (!opts?.quiet) notify("Não foi possível salvar a rota neste aparelho.");
        return false;
      } finally {
        savingRouteRef.current = false;
        setSavingRoute(false);
      }
    },
    [destination, origin, stops, speedCameras, settings, notify],
  );

  const loadPois = useCallback(
    async (category: PoiCategory | null) => {
      setPoiCategory(category);
      setPois([]);
      if (!category || !active) return;
      setPoiLoading(true);
      try {
        setPois(await api<Poi[]>("/api/pois", { body: { category, at: [origin.lng, origin.lat], ahead: encodePolyline(active.coords) } }));
      } catch (err) {
        notify(errorText(err));
      } finally {
        setPoiLoading(false);
      }
    },
    [active, origin.lng, origin.lat, notify],
  );

  /* -------------------------------- Navegação ------------------------------- */

  type WakeSentinel = EventTarget & { release: () => Promise<void> };
  const wake = useRef<WakeSentinel | null>(null);

  const releaseWakeLock = useCallback(() => {
    const lock = wake.current;
    wake.current = null;
    if (lock) void lock.release().catch(() => {});
  }, []);

  const acquireWakeLock = useCallback(() => {
    if (typeof navigator === "undefined" || wake.current) return;
    const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<WakeSentinel> } }).wakeLock;
    wl?.request("screen")
      .then((lock) => {
        if (!navRef.current || navRef.current.status === "arrived") {
          void lock.release().catch(() => {});
          return;
        }
        lock.addEventListener("release", () => {
          if (wake.current === lock) wake.current = null;
        });
        wake.current = lock;
      })
      .catch(() => {});
  }, []);

  const launch = useCallback(
    (r: RouteOption, mode: Mode, previous?: NavEngine) => {
      previous?.stop();
      const e = new NavEngine(
        r,
        mode,
        {
          onState: (s) => {
            navRef.current = s;
            setNav(s);
            const pose = engine.current?.pose;
            if (trailRecordingRef.current && pose && s.status === "active" && (s.mode === "simulation" || !s.gpsStale)) {
              const decision = trailRecorder.current.addAdaptiveFix({ lat: pose.lat, lon: pose.lng }, s.speedKmh, Date.now());
              if (decision.shouldRecord && Date.now() - lastTrailStatsAt.current >= 1000) {
                lastTrailStatsAt.current = Date.now();
                setTrailStats(trailRecorder.current.getStats());
              }
            }
          },
          onPrompt: (p) => voice.current?.say(p.text, p.priority),
          onOffRoute: (p) => {
            if (Date.now() < rerouteDeclinedUntil.current) return;
            setPendingReroute((prev) => {
              if (!prev) voice.current?.say("Você saiu da rota. Quer uma rota nova ou seguir a rota atual até o final?", "guide");
              return p;
            });
          },
          onGpsError: (m) => setToast(m),
        },
        1,
      );
      if (previous) e.inherit(previous);
      e.setSpeedCorrection(settingsRef.current.speedCorrectionKmh);
      engine.current = e;
      setLiveIncidents(null);
      setLiveTraffic(null);
      setSpeedCameras(null);
      setRoute(r);
      setRouteKey((k) => k + 1);
      setFollow(true);
      e.start();
    },
    [],
  );

  /** Pontos que ainda faltam a partir da posição atual. */
  const remainingPoints = useCallback((): LngLat[] => {
    const e = engine.current;
    const done = e ? e.route.steps.filter((s) => s.kind === "stop" && s.at < e.pose.at + 20).length : 0;
    const total = e ? e.route.steps.filter((s) => s.kind === "stop").length : 0;
    const rest = stops.slice(Math.max(0, stops.length - total + done));
    return [...rest, ...(destination ? [destination] : [])].map((p) => [p.lng, p.lat]);
  }, [stops, destination]);

  const reroute = useCallback(
    async (from: LngLat, points = remainingPoints()) => {
      const e = engine.current;
      if (!e) return false;
      if (!navigator.onLine) {
        // Recálculo offline no aparelho, combinando rotas baixadas/salvas.
        const dest = points[points.length - 1];
        const sources = [...(result?.routes ?? []), ...savedRoutesRef.current.map((r) => r.route)];
        const offline = dest && sources.length ? offlineRoute(from, dest, sources) : null;
        if (offline) {
          launch(offline, e.mode, e);
          voice.current?.say("Sem internet. Rota recalculada no aparelho.", "guide");
          notify("Sem internet — rota recalculada offline no celular.");
          return true;
        }
        e.rerouteFailed();
        if (Date.now() - offlineRerouteNoticeAt.current > 60000) {
          offlineRerouteNoticeAt.current = Date.now();
          notify("Sem internet — seguindo pela rota salva. Volte para o caminho destacado.");
          voice.current?.say("Sem internet. Siga de volta para a rota salva.", "guide");
        }
        return false;
      }
      try {
        const r = await api<RoutesResponse>("/api/routes", {
          body: { points: [from, ...points], avoidTolls: settings.avoidTolls, avoidHighways: settings.avoidHighways, avoidUnpaved: settings.avoidUnpaved, profile: settings.profile },
        });
        if (engine.current !== e) return false;
        launch(r.routes[0], e.mode, e);
        voice.current?.say("Rota recalculada.");
        void saveCurrentRoute(r.routes[0], { quiet: true });
        return true;
      } catch (err) {
        e.rerouteFailed();
        notify(navigator.onLine ? errorText(err) : "Sem internet — seguindo pela rota salva. Volte para o caminho destacado.");
        return false;
      }
    },
    [remainingPoints, settings.avoidTolls, settings.avoidHighways, settings.avoidUnpaved, settings.profile, launch, notify, saveCurrentRoute, result],
  );
  useEffect(() => {
    rerouteRef.current = reroute;
  }, [reroute]);

  const start = useCallback(
    (mode: Mode) => {
      if (!active) return;
      setPois([]);
      setPoiCategory(null);
      setCopilot(false);
      launch(active, mode);
      // Salva no aparelho para continuar mesmo se a internet cair no caminho.
      void saveCurrentRoute(active);
      const goal = destination?.name ?? "o destino";
      voice.current?.say(`${mode === "simulation" ? "Simulação" : "Navegação"} para ${goal} iniciada.`);
      acquireWakeLock();
    },
    [active, destination, launch, acquireWakeLock, saveCurrentRoute],
  );

  /** Retoma a rota salva no aparelho, sem nenhuma chamada de rede. */
  useEffect(() => {
    if (pendingAutoSave.current && active && !navigating) {
      pendingAutoSave.current = false;
      void saveCurrentRoute(active);
    }
  }, [active, navigating, saveCurrentRoute]);
  const resumeEntry = useCallback((entry: SavedRoute) => {
    skipFetch.current = true;
    request.current++;
    setOrigin(entry.origin);
    setDestination(entry.destination);
    setStops(entry.stops);
    setSettings((s) => ({ ...s, ...entry.settings }));
    setResult({ routes: [entry.route], traffic: { live: false, sources: [], failed: [] }, warnings: [] });
    setActiveId(entry.route.id);
    setSpeedCameras(entry.speedCameras);
    setPois([]);
    setPoiCategory(null);
    setCopilot(false);
    launch(entry.route, "gps");
    voice.current?.say(`Navegando pela rota salva para ${entry.destination.name}.`);
    acquireWakeLock();
    if (!navigator.onLine) notify("Sem internet — navegando pela rota salva no celular.");
  }, [launch, acquireWakeLock, notify]);
  const applyDetour = useCallback(async () => {
    if (!detour || !route || !destination) return;
    const pose = engine.current?.pose;
    if (!pose) return;
    // Ponto de retomada: 1,5 km depois do trânsito parado, na rota original.
    const target = detour.at + 1500;
    let acc = 0;
    let rejoin: [number, number] = route.coords[route.coords.length - 1];
    for (let i = 1; i < route.coords.length; i++) {
      const [x1, y1] = route.coords[i - 1];
      const [x2, y2] = route.coords[i];
      acc += Math.hypot((x2 - x1) * 111320 * Math.cos((y1 * Math.PI) / 180), (y2 - y1) * 110540);
      if (acc >= target) { rejoin = route.coords[i]; break; }
    }
    try {
      notify("Calculando desvio curto para contornar o trânsito parado…");
      const data = await api<RoutesResponse>("/api/routes", {
        body: {
          points: [[pose.lng, pose.lat], rejoin, [destination.lng, destination.lat]],
          avoidTolls: settings.avoidTolls,
          avoidHighways: settings.avoidHighways, avoidUnpaved: settings.avoidUnpaved,
          profile: settings.profile,
        },
      });
      const best = data.routes[0];
      if (!best) throw new Error("sem desvio");
      skipFetch.current = true;
      setResult(data);
      setActiveId(best.id);
      setDetourDismissed(detour.id);
      launch(best, "gps");
      voice.current?.say("Desvio aplicado. Contornando o trânsito parado e retomando a rota em seguida.", "guide");
      notify("Desvio aplicado — retomando a rota depois do congestionamento.");
    } catch {
      notify("Não consegui calcular o desvio agora. Seguindo pela rota atual.");
    }
  }, [detour, route, destination, settings, launch, notify]);

  const resumeSavedRoute = useCallback(() => {
    if (!savedRoute) return;
    skipFetch.current = true;
    request.current++;
    setOrigin(savedRoute.origin);
    setDestination(savedRoute.destination);
    setStops(savedRoute.stops);
    setSettings((s) => ({ ...s, ...savedRoute.settings }));
    setResult({ routes: [savedRoute.route], traffic: { live: false, sources: [], failed: [] }, warnings: [] });
    setActiveId(savedRoute.route.id);
    setSpeedCameras(savedRoute.speedCameras);
    setPois([]);
    setPoiCategory(null);
    setCopilot(false);
    launch(savedRoute.route, "gps");
    voice.current?.say(`Continuando a rota salva para ${savedRoute.destination.name}.`);
    acquireWakeLock();
    if (!navigator.onLine) notify("Sem internet — navegando pela rota salva no celular.");
  }, [savedRoute, launch, acquireWakeLock, notify]);

  const deleteSavedRoute = useCallback(async () => {
    await clearSavedRoute().catch(() => {});
    setSavedRoute(null);
    notify("Rota salva apagada do celular.");
  }, [notify]);


  const finishTrailRecording = useCallback(async () => {
    if (!trailRecordingRef.current) return;
    trailRecordingRef.current = false;
    trailRecorder.current.stop();
    setTrailRecording(false);
    const points = trailRecorder.current.getTrack();
    if (points.length < 2) {
      notify("A trilha precisa de pelo menos dois pontos para ser salva.");
      return;
    }
    const now = new Date().toISOString();
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `trail-${Date.now()}`;
    const name = `Trilha ${new Date().toLocaleString("pt-BR")}`;
    try {
      await saveTrack({ id, name, createdAt: now, updatedAt: now, points, gpx: createGpx(name, points, trailWaypoints) });
      setTrailItems(await listTracks());
      setTrailStats(trailRecorder.current.getStats());
      notify("Trilha salva no armazenamento deste aparelho.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Não foi possível salvar a trilha.");
    }
  }, [notify, trailWaypoints]);

  const toggleTrailRecording = useCallback(() => {
    if (trailRecordingRef.current) {
      void finishTrailRecording();
      return;
    }
    if (!engine.current || !navRef.current) {
      notify("Inicie uma navegação ou simulação antes de gravar uma trilha.");
      return;
    }
    trailRecorder.current = new TrailRecorder(trailProfile);
    trailRecorder.current.start();
    trailRecordingRef.current = true;
    lastTrailStatsAt.current = 0;
    setTrailStats(null);
    setTrailRecording(true);
    notify("Gravação de trilha iniciada.");
  }, [finishTrailRecording, notify, trailProfile]);

  const importGpxFile = useCallback(async (file: File) => {
    try {
      const xml = await file.text();
      const parsed = parseGpx(xml);
      const now = new Date().toISOString();
      const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `gpx-${Date.now()}`;
      await saveTrack({ id, name: parsed.name || file.name.replace(/\.gpx$/i, ""), createdAt: now, updatedAt: now, points: parsed.points, gpx: xml });
      for (const point of parsed.waypoints) {
        saveWaypoint(window.localStorage, {
          lat: point.lat, lon: point.lon, elevationM: point.elevationM, name: point.name,
          description: point.description, category: point.category,
        });
      }
      setTrailWaypoints(readWaypoints(window.localStorage));
      setTrailItems(await listTracks());
      setTrailStats(calculateTrailStats(parsed.points));
      notify(`GPX importado: ${parsed.points.length} pontos de trilha e ${parsed.waypoints.length} waypoints.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Falha ao importar o arquivo GPX.");
    }
  }, [notify]);

  const exportLastGpx = useCallback(async () => {
    try {
      const points = trailRecorder.current.getTrack();
      const summaries = await listTracks();
      const latest = summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      let xml = latest ? (await getTrack(latest.id))?.gpx ?? "" : "";
      if (!xml && points.length >= 2) xml = createGpx("Trilha NEXUS", points, trailWaypoints);
      if (!xml) { notify("Nenhuma trilha disponível para exportar."); return; }
      const url = URL.createObjectURL(new Blob([xml], { type: "application/gpx+xml;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "trilha-nexus.gpx";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Falha ao exportar GPX.");
    }
  }, [notify, trailWaypoints]);

  const saveCurrentWaypoint = useCallback(() => {
    const pose = engine.current?.pose;
    if (!pose && origin.id === "default") { notify("Defina sua localização antes de salvar um waypoint."); return; }
    const lat = pose?.lat ?? origin.lat, lon = pose?.lng ?? origin.lng;
    try {
      const waypoint = saveWaypoint(window.localStorage, {
        lat, lon, name: `Waypoint ${trailWaypoints.length + 1}`,
        description: "Salvo no NEXUS GPS AI",
      });
      setTrailWaypoints(readWaypoints(window.localStorage));
      notify(`Waypoint salvo: ${waypoint.name}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Não foi possível salvar o waypoint.");
    }
  }, [origin.id, origin.lat, origin.lng, trailWaypoints.length, notify]);

  const removeTrailWaypoint = useCallback((id: string) => {
    try {
      deleteWaypoint(window.localStorage, id);
      setTrailWaypoints(readWaypoints(window.localStorage));
    } catch { notify("Não foi possível remover o waypoint."); }
  }, [notify]);

  const addWaypointToRoute = useCallback((waypoint: TrailWaypoint) => {
    const place: PlaceHit = {
      id: waypoint.id, name: waypoint.name, detail: waypoint.description ?? "Waypoint salvo",
      lat: waypoint.lat, lng: waypoint.lon,
    };
    setStops((current) => current.length >= 6 ? current : [...current, place]);
    notify("Waypoint adicionado às paradas da rota.");
  }, [notify]);

  const enableCompass = useCallback(async () => {
    const permission = await requestCompassPermission();
    if (permission === "denied") { notify("Permissão da bússola negada pelo dispositivo."); return; }
    setCompassEnabled(true);
    notify("Bússola ativada. A leitura depende do sensor disponível no aparelho.");
  }, [notify]);

  const stopShare = useCallback(async () => {
    if (!shareToken) return;
    setShareToken(null);
    await api(`/api/share/${shareToken}`, { method: "DELETE" }).catch(() => {});
  }, [shareToken]);

  const end = useCallback(() => {
    if (trailRecordingRef.current) void finishTrailRecording();
    const e = engine.current;
    if (!e) return;
    const summary = e.summary();
    const arrived = navRef.current?.status === "arrived";
    e.stop();
    radarAlerts.current.clear();
    voice.current?.stop();
    releaseWakeLock();
    if (e.mode === "gps" && summary.distanceM > 500) {
      const totalKm = addDriveMeters(summary.distanceM);
      notify(`Quilometragem do app: ${totalKm.toFixed(1).replace(".", ",")} km.`);
    }
    if (user && settings.recordDrives && e.mode === "gps" && summary.distanceM > 500)
      api("/api/drives", { body: { destName: destination?.name ?? "Destino", ...summary } })
        .then(() => notify("Resumo da viagem gravado."))
        .catch(() => {});
    if (shareToken && arrived)
      void api(`/api/share/${shareToken}`, { method: "PATCH", body: { lat: e.pose.lat, lng: e.pose.lng, remainingM: 0, remainingS: 0, arrived: true } }).catch(() => {});
    else void stopShare();
    setShareToken(null);
    engine.current = null;
    navRef.current = null;
    setNav(null);
    setRoute(null);
    setStreet(false);
    if (arrived) {
      clear();
      void clearSavedRoute().catch(() => {});
      setSavedRoute(null);
    }
  }, [user, settings.recordDrives, destination, shareToken, stopShare, notify, clear, releaseWakeLock, finishTrailRecording]);

  // Reativa o Wake Lock no Android Chrome ao retornar ao app com navegação em andamento.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && navRef.current && navRef.current.status !== "arrived") {
        acquireWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [acquireWakeLock]);

  useEffect(
    () => () => {
      engine.current?.stop();
      voice.current?.stop();
      releaseWakeLock();
    },
    [releaseWakeLock],
  );

  // Atualiza o link compartilhado a cada 20 s.
  useEffect(() => {
    if (!shareToken) return;
    const t = setInterval(() => {
      const e = engine.current;
      const s = navRef.current;
      if (e && s)
        void api(`/api/share/${shareToken}`, {
          method: "PATCH",
          body: { lat: e.pose.lat, lng: e.pose.lng, remainingM: Math.round(s.remainingM), remainingS: Math.round(s.remainingS), arrived: s.status === "arrived" },
        }).catch(() => {});
    }, 20000);
    return () => clearInterval(t);
  }, [shareToken]);

  /* --------------------------------- Copiloto -------------------------------- */

  const copilotContext = useCallback(() => {
    const e = engine.current;
    const s = navRef.current;
    const plannedRoute = e?.route ?? active;
    const at = e?.pose.at ?? 0;
    return {
      position: e ? [e.pose.lng, e.pose.lat] : [origin.lng, origin.lat],
      positionSource: e ? (e.mode === "gps" ? "gps" : "simulation") : origin.id === "default" ? "default" : "gps",
      avoidTolls: settings.avoidTolls,
      avoidHighways: settings.avoidHighways, avoidUnpaved: settings.avoidUnpaved,
      profile: settings.profile,
      speedKmh: s?.speedKmh ?? 0,
      trip:
        plannedRoute && destination
          ? {
              destination: destination.name.slice(0, 200),
              remainingM: s?.remainingM ?? plannedRoute.distance,
              remainingS: s?.remainingS ?? plannedRoute.duration + plannedRoute.delay,
              ahead: encodePolyline(e ? e.path.slice(at, e.path.length) : plannedRoute.coords),
              curves: plannedRoute.curves
                .filter((c) => c.at > at)
                .slice(0, 40)
                .map((c) => ({ in: c.at - at, side: c.side, advisory: c.advisory, dangerous: c.dangerous })),
            }
          : null,
    };
  }, [active, origin, destination, settings.avoidTolls, settings.avoidHighways, settings.avoidUnpaved, settings.profile]);

  const addStop = useCallback(
    async (p: PlaceHit) => {
      if (stops.length >= 6) return notify("Use no máximo 6 paradas.");
      const e = engine.current;
      if (!e) {
        setPois([]);
        setPoiCategory(null);
        setStops((s) => [...s.filter((x) => x.id !== p.id), p]);
        notify(`Parada adicionada: ${p.name}`);
        return;
      }
      setPois([]);
      setCopilot(false);
      const ok = await reroute([e.pose.lng, e.pose.lat], [[p.lng, p.lat], ...remainingPoints()]);
      if (ok) {
        setStops((s) => [...s.slice(0, s.length - Math.max(0, remainingPoints().length - 1)), p, ...s.slice(s.length - Math.max(0, remainingPoints().length - 1))]);
        notify(`Parada adicionada: ${p.name}`);
      }
    },
    [stops.length, notify, reroute, remainingPoints],
  );

  const goTo = useCallback((p: PlaceHit) => {
    setPois([]);
    setStops([]);
    setDestination(p);
  }, []);

  const pickPoi = useCallback((p: Poi) => (destination ? void addStop(p) : goTo(p)), [destination, addStop, goTo]);

  const stopFreeDrive = useCallback(() => {
    if (freeWatch.current !== null) navigator.geolocation.clearWatch(freeWatch.current);
    freeWatch.current = null;
    setFreePos(null);
    releaseWakeLock();
  }, [releaseWakeLock]);

  const startFreeDrive = useCallback(() => {
    if (!("geolocation" in navigator)) { notify("Este aparelho não liberou o GPS."); return; }
    setCopilot(false);
    setFollow(true);
    freeRadarSeen.current.clear();
    freeCheckAt.current = 0;
    freeFuser.current.reset();
    freeLastStamp.current = 0;
    const onPos = (pos: GeolocationPosition) => {
      if (pos.timestamp && pos.timestamp === freeLastStamp.current) return;
      freeLastStamp.current = pos.timestamp;
      // Mesmo filtro da navegação com rota: pondera pela accuracy, rejeita
      // salto implausível e não gira parado. Antes o modo livre usava o
      // fix cru e o marcador tremia/girava à toa.
      const fused = freeFuser.current.update({
        lng: pos.coords.longitude,
        lat: pos.coords.latitude,
        accuracy: Math.max(3, pos.coords.accuracy ?? 30),
        heading: pos.coords.heading !== null && !Number.isNaN(pos.coords.heading) ? pos.coords.heading : null,
        speed: pos.coords.speed ?? null,
        time: performance.now(),
      }, null);
      if (fused.stale && freePosRef.current) return;
      const lng = fused.lng;
      const lat = fused.lat;
      const heading = fused.speed > 2 && fused.heading !== null ? fused.heading : freePosRef.current?.heading ?? fused.heading ?? 0;
      setFreePos({ lng, lat, heading, accuracy: Math.round(fused.accuracy), speedKmh: calibratedSpeedKmh(Math.max(0, fused.speed * 3.6), settingsRef.current.speedCorrectionKmh) });
      setOrigin((o) => ({ ...o, lng, lat }));
      // Trânsito e radares à frente, de tempos em tempos.
      if (Date.now() - freeCheckAt.current < 30000 || !navigator.onLine) return;
      freeCheckAt.current = Date.now();
      void api<{ items: Incident[] }>(`/api/incidents?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}`)
        .then((d) => setNearby(d.items ?? [])).catch(() => {});
      const h = (heading * Math.PI) / 180;
      const ahead: LngLat = [lng + (Math.sin(h) * 4000) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (Math.cos(h) * 4000) / 110540];
      void api<SpeedCamera[]>("/api/speed-cameras", { body: { coords: [[lng, lat], ahead] } })
        .then((cams) => {
          setSpeedCameras(cams);
          const near = cams.find((c) => c.at > 50 && c.at < 800 && !freeRadarSeen.current.has(c.id));
          if (near) {
            freeRadarSeen.current.add(near.id);
            voice.current?.say(`Atenção, radar a ${Math.round(near.at)} metros${near.maxspeed ? `, limite de ${near.maxspeed} quilômetros por hora` : ""}.`, "guide", true); setToast(`Radar a ${Math.round(near.at)} metros${near.maxspeed ? ` · limite ${near.maxspeed}` : ""}`); try { navigator.vibrate?.(200); } catch { /* sem vibracao */ }
          }
        }).catch(() => {});
    };
    navigator.geolocation.getCurrentPosition(onPos, () => notify("Não consegui pegar sua posição. Libere o GPS e tente de novo."), { enableHighAccuracy: true, timeout: 10000 });
    freeWatch.current = navigator.geolocation.watchPosition(onPos, () => {}, { enableHighAccuracy: true, maximumAge: 1000 });
    acquireWakeLock();
    voice.current?.say("Modo livre. Sem destino, eu sigo você.");
    notify("Navegação sem rota ligada — mapa, velocidade, radares e trânsito seguindo você.");
  }, [acquireWakeLock, notify]);

  /** Controle total: a Muse executa as funções reais do app. */
  const applyControl = useCallback(
    (c: CopilotControl) => {
      const criterionLabel = { fastest: "mais rápida", shortest: "mais curta", cheapest: "mais barata", first: "recomendada" } as const;
      const pickRoute = (routes: RouteOption[], criterion: keyof typeof criterionLabel) => {
        if (criterion === "first") return routes[0];
        const sorted = [...routes].sort((a, b) =>
          criterion === "fastest"
            ? a.duration + a.delay - (b.duration + b.delay)
            : criterion === "shortest"
              ? a.distance - b.distance
              : (a.tollKm ?? Number.POSITIVE_INFINITY) - (b.tollKm ?? Number.POSITIVE_INFINITY) ||
                a.duration + a.delay - (b.duration + b.delay),
        );
        return sorted[0];
      };
      switch (c.command) {
        case "start-navigation":
          if (engine.current) notify("A navegação já está em andamento.");
          else if (!active) notify("Trace uma rota primeiro e eu começo na hora.");
          else start(c.mode ?? "gps");
          break;
        case "select-route": {
          const e = engine.current;
          if (e) {
            // Navegando, as alternativas antigas saíram da origem: recalcula
            // da posição atual e troca para a escolhida pelo critério.
            void api<RoutesResponse>("/api/routes", {
              body: {
                points: [[e.pose.lng, e.pose.lat], ...remainingPoints()],
                avoidTolls: settings.avoidTolls,
                avoidHighways: settings.avoidHighways, avoidUnpaved: settings.avoidUnpaved,
                profile: settings.profile,
              },
            })
              .then((r) => {
                if (engine.current !== e) return;
                const chosen = pickRoute(r.routes, c.criterion);
                setResult(r);
                setActiveId(chosen.id);
                setCopilot(false);
                launch(chosen, e.mode, e);
                void saveCurrentRoute(chosen, { quiet: true });
                notify(`Rota ${criterionLabel[c.criterion]}: ${fmtDistance(chosen.distance)} em ${fmtDuration(chosen.duration + chosen.delay)}.`);
                voice.current?.say(`Rota ${criterionLabel[c.criterion]} ativada.`);
              })
              .catch((err) => notify(errorText(err)));
          } else if (result?.routes.length) {
            const chosen = pickRoute(result.routes, c.criterion);
            setActiveId(chosen.id);
            notify(
              `Rota ${criterionLabel[c.criterion]}${chosen.via ? ` por ${chosen.via}` : ""}: ${fmtDistance(chosen.distance)} em ${fmtDuration(chosen.duration + chosen.delay)}${c.criterion === "cheapest" && chosen.tollKm === null ? " (pedágios não confirmados)" : ""}.`,
            );
          } else notify("Trace uma rota primeiro para eu comparar as alternativas.");
          break;
        }
        case "add-stop":
          void addStop(c.place);
          break;
        case "free-drive":
          if (c.on) { if (engine.current) end(); startFreeDrive(); }
          else stopFreeDrive();
          break;
        case "save-route": {
          const current = engine.current?.route ?? route ?? active;
          if (!current) notify("Trace uma rota primeiro e eu salvo no celular.");
          else void saveCurrentRoute(current);
          break;
        }
        case "clear-route":
          if (engine.current) end();
          clear();
          notify("Rota limpa.");
          break;
        case "swap-origin-destination": {
          if (!destination) {
            notify("Trace uma rota primeiro para eu inverter origem e destino.");
            break;
          }
          const from = origin;
          const to = destination;
          const reversedStops = [...stops].reverse();
          if (engine.current) end();
          setOrigin(to);
          setDestination(from);
          setStops(reversedStops);
          setResult(null);
          setActiveId(null);
          notify(`Invertido: agora de ${to.name} para ${from.name}.`);
          break;
        }
        case "follow":
          setFollow(c.on);
          notify(c.on ? "Seguindo o carro no mapa." : "Mapa livre, sem seguir o carro.");
          break;
        case "camera":
          setCamera(c.camera);
          if (engine.current && settings.view !== "driver") update({ view: "driver" });
          notify(c.camera === "cockpit" ? "Câmera interna do carro." : "Câmera atrás do carro.");
          break;
        case "street-photos":
          setStreet(c.on);
          notify(c.on ? "Fotos reais da rua abertas." : "Fotos reais da rua fechadas.");
          break;
        case "open-dialog":
          if (!engine.current) notify(c.dialog === "report" ? "Inicie a navegação para registrar um alerta daqui." : "Inicie a navegação para compartilhar a chegada.");
          else {
            setDialog(c.dialog);
            setCopilot(false);
          }
          break;
        case "trail-recording":
          if (c.on === trailRecordingRef.current) notify(c.on ? "A gravação de trilha já está ligada." : "A gravação de trilha já está desligada.");
          else toggleTrailRecording();
          break;
        case "compass":
          if (c.on) void enableCompass();
          else {
            setCompassEnabled(false);
            setCompassHeading(null);
            notify("Bússola desligada.");
          }
          break;
        case "settings": {
          const { leadDelta, lead: leadValue, ...rest } = c.patch;
          const patch: Partial<Settings> = { ...rest };
          const clampLead = (v: number) => Math.round(Math.min(1.6, Math.max(0.7, v)) * 100) / 100;
          if (leadValue !== undefined) patch.lead = clampLead(leadValue);
          if (leadDelta !== undefined) patch.lead = clampLead(settings.lead + leadDelta);
          update(patch);
          const parts: string[] = [];
          if (patch.profile) parts.push(`perfil ${PROFILES[patch.profile].toLowerCase()}`);
          if (patch.avoidTolls !== undefined) parts.push(patch.avoidTolls ? "evitar pedágio" : "pedágio liberado");
          if (patch.avoidHighways !== undefined) parts.push(patch.avoidHighways ? "evitar rodovias" : "rodovias liberadas");
          if (patch.voice !== undefined) parts.push(patch.voice ? "voz ligada" : "voz desligada");
          if (patch.lead !== undefined) parts.push(leadDelta !== undefined && leadDelta < 0 ? "avisos mais tarde" : "avisos mais cedo");
          if (patch.recordDrives !== undefined) parts.push(patch.recordDrives ? "gravar viagens" : "não gravar viagens");
          notify(parts.length ? `Configurado: ${parts.join(", ")}.` : "Configuração atualizada.");
          break;
        }
      }
    },
    [active, start, result, settings, remainingPoints, launch, addStop, end, clear, origin, destination, stops, update, notify, toggleTrailRecording, enableCompass, saveCurrentRoute, route, startFreeDrive, stopFreeDrive],
  );

  const onAction = useCallback(
    (a: CopilotAction) => {
      if (a.type === "routes") {
        // A rota já veio calculada: evita buscar de novo.
        skipFetch.current = true;
        request.current++;
        setLoading(false);
        setError("");
        setStops([]);
        setDestination({ ...a.destination });
        setSettings((s) => ({ ...s, avoidTolls: a.avoidTolls, avoidHighways: a.avoidHighways }));
        applyResult(a.result);
      } else if (a.type === "pois") setPois(a.items);
      else if (a.type === "view") update({ view: a.view });
      else if (a.type === "voice") update({ voice: a.on });
      else if (a.type === "control") applyControl(a.control);
      else end();
    },
    [applyResult, update, end, applyControl],
  );

  const useRoute = useCallback(
    (a: Extract<CopilotAction, { type: "routes" }>) => {
      const e = engine.current;
      if (!e) return onAction(a);
      setDestination(a.destination);
      setStops([]);
      setResult(a.result);
      setActiveId(a.result.routes[0].id);
      setCopilot(false);
      launch(a.result.routes[0], e.mode, e);
      void saveCurrentRoute(a.result.routes[0], { destination: a.destination, stops: [] });
    },
    [launch, onAction, saveCurrentRoute],
  );

  const streetTarget = useCallback((): StreetTarget => {
    const e = engine.current;
    if (!e) {
      return { point: [origin.lng, origin.lat], heading: null, crossing: null };
    }
    const n = navRef.current?.next;
    return {
      point: [e.pose.lng, e.pose.lat],
      heading: e.pose.heading,
      crossing: n && n.distance < 400 && roadName(n.step) ? `${roadName(n.step)} em ${fmtDistance(n.distance)}` : null,
    };
  }, [origin]);

  const originPoint = useMemo<LngLat>(() => [origin.lng, origin.lat], [origin.lng, origin.lat]);
  const destPoint = useMemo<LngLat | null>(() => (destination ? [destination.lng, destination.lat] : null), [destination]);
  const stopPoints = useMemo<LngLat[]>(() => stops.map((s) => [s.lng, s.lat]), [stops]);
  const mapRoutes = useMemo(() => (route ? [route] : (result?.routes ?? NO_ROUTES)), [route, result]);
  const planLngLats = useMemo<LngLat[] | null>(
    () => (planPoints ? planPoints.map((pt) => [pt.lng, pt.lat] as LngLat) : null),
    [planPoints],
  );
  const unfollow = useCallback(() => setFollow(false), []);
  const savedCamerasRef = useRef(savedRoute?.speedCameras);
  useEffect(() => { savedCamerasRef.current = savedRoute?.speedCameras; }, [savedRoute?.speedCameras]);
  const handleSpeedCameras = useCallback((items: SpeedCamera[]) => {
    // Sem rede, não apaga os radares salvos com a rota.
    if (items.length || navigator.onLine || !savedCamerasRef.current?.length) setSpeedCameras(items);
  }, []);
  const routePath = useMemo(() => (route ? new Path(route.coords) : null), [route]);
  const sourceLabel = !nav
    ? ""
    : nav.mode === "simulation"
      ? "Simulação"
      : nav.gpsQuality === "sem sinal"
        ? "GPS sem sinal"
        : nav.status !== "active"
        ? "Aguardando GPS"
        : `GPS fundido ±${nav.accuracy} m`;
  const effectiveRoute = useMemo<RouteOption | null>(() => {
    if (!route) return null;
    if (!liveIncidents) return route;
    const merged = new Map<string, Incident>();
    for (const item of route.incidents) merged.set(item.id, item);
    for (const item of liveIncidents) merged.set(item.id, item);
    return { ...route, incidents: [...merged.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)) };
  }, [route, liveIncidents]);
  const mapIncidents = effectiveRoute ? effectiveRoute.incidents : (active?.incidents ?? (nearby.length ? nearby : NO_INCIDENTS));
  const free = freePos !== null;
  const driver = navigating && settings.view === "driver";
  const modes = (navigating || free ? ["2d", "physical", "aerial", "driver"] : ["2d", "physical", "aerial"]) as ViewMode[];
  const shownView: ViewMode = !navigating && !free && settings.view === "driver" ? "aerial" : settings.view;

  return (
    <div className="flex h-dvh flex-col-reverse overflow-hidden wide:flex-row">
      <h1 className="sr-only">NEXUS GPS AI</h1>
      {!navigating && !free && !planPoints && <AppNav signedIn={Boolean(user)} />}

      {!navigating && !free && !planPoints && (
        <aside aria-label="Planejar rota" className="z-20 flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain touch-pan-y [webkit-overflow-scrolling:touch] bg-panel max-lg:rounded-t-2xl wide:flex-none wide:max-h-none wide:w-96 wide:rounded-none wide:border-r wide:border-edge short:w-80">
          {planner()}
        </aside>
      )}

      <div className={`map-pane relative flex min-h-[55dvh] min-w-0 flex-1 overflow-hidden lg:min-h-screen ${!navigating && !free && !planPoints ? "max-lg:h-[32dvh]" : "max-lg:h-full"} ${street ? "flex-col short:flex-row lg:flex-row" : ""}`}>
        {street && (
          <div className="h-[40%] shrink-0 short:h-full short:w-[42%] lg:h-full lg:w-[44%]">
            <StreetPanel getTarget={streetTarget} moving={navigating} onClose={() => setStreet(false)} />
          </div>
        )}
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <MapCanvas
            view={shownView === "2d" || shownView === "physical" ? shownView : "aerial"}
            hidden={driver}
            origin={originPoint}
            destination={free ? null : destPoint}
            stops={stopPoints}
            routes={free ? NO_ROUTES : mapRoutes}
            activeId={route?.id ?? activeId}
            incidents={mapIncidents}
            pois={pois}
            engine={engine}
            navigating={navigating}
            follow={follow}
            onUnfollow={unfollow}
            onPickRoute={setActiveId}
            onPickPoi={pickPoi}
            onPickPoint={pickPoint}
            onSpeedCameras={handleSpeedCameras}
            savedSpeedCameras={savedRoute?.speedCameras}
            freePos={freePos}
            planPoints={planLngLats}
          />
          {driver && <DriverView engine={engine} nav={navRef} routeKey={routeKey} camera={camera} />}
          {navigating && nav && <CurveHelp nav={nav} route={effectiveRoute ?? route} />}
          {detour && navigating && (
            <div role="alert" className="absolute top-16 left-1/2 z-30 w-[min(22rem,calc(100%-2rem))] -translate-x-1/2 rounded-2xl bg-amber-500/95 px-4 py-2.5 text-center shadow-lg">
              <p className="text-sm font-extrabold text-amber-950">🚗 Trânsito parado a {detour.dist} m</p>
              <div className="mt-1.5 flex justify-center gap-2">
                <button type="button" onClick={() => void applyDetour()} className="rounded-full bg-amber-950 px-4 py-1.5 text-sm font-extrabold text-white">Desviar e retomar</button>
                <button type="button" onClick={() => setDetourDismissed(detour.id)} className="rounded-full bg-white/70 px-3 py-1.5 text-sm font-bold text-amber-950">Seguir assim</button>
              </div>
            </div>
          )}
          {riskAlert && (
            <p role="alert" className="absolute top-3 left-1/2 z-30 w-[min(22rem,calc(100%-2rem))] -translate-x-1/2 rounded-2xl bg-red-600/95 px-4 py-2.5 text-center text-sm font-extrabold text-white shadow-lg">
              {riskAlert}
            </p>
          )}

          {!navigating && !free && (
            <>
              <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-2">
                <ViewSwitch modes={modes} value={shownView} onChange={(view) => update({ view: view === "aerial" ? "driver" : view })} />
                <button type="button" className="hud-btn" aria-label={fullscreen ? "Sair da tela inteira" : "Tela inteira"} aria-pressed={fullscreen} onClick={toggleFullscreen}>
                  {fullscreen ? <Minimize className="size-5" aria-hidden /> : <Maximize className="size-5" aria-hidden />}
                </button>
                <button type="button" className="hud-btn" aria-label="Mais opções" aria-expanded={dockOpen} onClick={() => setDockOpen((v) => !v)}>
                  <MoreHorizontal className="size-5" aria-hidden />
                </button>
                {dockOpen && (
                  <button type="button" className="hud-btn" aria-label="Fotos reais da rua" aria-pressed={street} onClick={() => { setStreet((v) => !v); setDockOpen(false); }}>
                    <Camera className="size-5" aria-hidden />
                  </button>
                )}
              </div>
            </>
          )}

          {!navigating && !free && !planPoints && (
            <div className="absolute bottom-24 left-3 z-20 flex flex-col items-start gap-2">
              <button type="button" onClick={() => { setPlanPoints([]); notify("Toque no mapa para ligar os pontos da rota."); }} className="hud-glass rounded-full px-4 py-2.5 text-sm font-extrabold text-white">
                📍 Ligar pontos
              </button>
              <button type="button" onClick={startFreeDrive} className="hud-glass rounded-full px-4 py-2.5 text-sm font-extrabold text-white">
                Dirigir sem rota
              </button>
            </div>
          )}
          {planPoints && (
            <div className="hud-glass absolute inset-x-3 bottom-6 z-20 rounded-3xl p-3 text-white">
              <p className="mb-2 text-sm font-extrabold">
                {planPoints.length === 0
                  ? "Toque no mapa no ponto de partida"
                  : planPoints.length === 1
                    ? "Partida marcada — toque nos próximos pontos"
                    : `${planPoints.length} pontos ligados — toque para adicionar ou gere a rota`}
              </p>
              {planPoints.length > 0 && (
                <p className="mb-2 truncate text-xs text-slate-300">{planPoints.map((pt, i) => `${i + 1}. ${pt.name}`).join("  →  ")}</p>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={generateFromPoints} disabled={planPoints.length < 2} className="flex-1 rounded-full bg-emerald-500 px-4 py-2.5 text-sm font-extrabold text-white disabled:opacity-40">
                  Gerar rota
                </button>
                <button type="button" onClick={() => setPlanPoints((pts) => (pts ? pts.slice(0, -1) : pts))} disabled={!planPoints.length} className="rounded-full bg-white/15 px-4 py-2.5 text-sm font-extrabold disabled:opacity-40">
                  Desfazer
                </button>
                <button type="button" onClick={() => setPlanPoints(null)} className="rounded-full bg-red-500/90 px-4 py-2.5 text-sm font-extrabold">
                  Cancelar
                </button>
              </div>
            </div>
          )}
          {free && freePos && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="hud-glass pointer-events-auto rounded-full px-4 py-2 text-sm font-extrabold text-white">Modo livre — sem destino</p>
                <div className="pointer-events-auto">
                  <ViewSwitch modes={modes} value={shownView} onChange={(view) => update({ view })} />
                </div>
              </div>
              <div className="flex items-end justify-between gap-3">
                <div className="pointer-events-auto flex flex-col items-center gap-1.5">
                  <div className="hud-glass flex size-24 flex-col items-center justify-center rounded-full text-white">
                    <span className="text-3xl leading-none font-extrabold">{Math.round(freePos.speedKmh)}</span>
                    <span className="text-[10px] font-bold tracking-wide text-slate-300">km/h</span>
                  </div>
                  {freePos.accuracy !== undefined && (
                    <p className="hud-glass rounded-full px-2.5 py-1 text-[11px] font-bold text-slate-200">GPS ±{freePos.accuracy}m</p>
                  )}
                </div>
                <div className="pointer-events-auto flex flex-col items-end gap-2">
                  <p className="hud-glass rounded-full px-3 py-1.5 text-xs font-bold text-slate-200">
                    {nearby.length ? `${nearby.length} alerta(s) de trânsito por perto` : "Sem alertas por perto"}
                  </p>
                  <button type="button" onClick={stopFreeDrive} className="rounded-full bg-red-500/90 px-4 py-2 text-sm font-extrabold text-white">Encerrar</button>
                </div>
              </div>
            </div>
          )}
          {navigating && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3 *:pointer-events-none lg:p-4">
              <div className="flex items-start justify-between gap-3">
                <div className={`pointer-events-auto space-y-2 short:max-w-72 ${street ? "w-[min(19.5rem,calc(100%-7.5rem))]" : "w-[min(23rem,calc(100%-4.25rem))] tight:w-[min(19.5rem,calc(100%-7.5rem))]"}`}>
                  <ManeuverCard nav={nav} compact />
                  <RadarNotice nav={nav} cameras={speedCameras} />
                  <RoadNotice nav={nav} route={effectiveRoute ?? route} />
                  {nav.mode !== "simulation" && <GpsStatus nav={nav} compact onRetry={() => engine.current?.retryGps()} />}
                </div>
                <div className="pointer-events-auto flex flex-col items-end gap-2">
                  <div className={`hidden ${street ? "xl:block" : "sm:block"}`}>
                    <ViewSwitch modes={modes} value={settings.view} onChange={(view) => update({ view })} />
                  </div>
                  <div className="hud-glass flex flex-col items-center gap-0.5 rounded-full p-1">
                    <button type="button" className={`hud-dock-btn ${street ? "xl:hidden" : "sm:hidden"}`} aria-label={`Trocar visão. Atual: ${VIEW_MODES[settings.view]}`} onClick={() => update({ view: modes[(modes.indexOf(settings.view) + 1) % modes.length] })}>
                      <span className="text-sm font-extrabold">{settings.view === "2d" ? "2D" : settings.view === "physical" ? "Físico" : settings.view === "aerial" ? "3D" : "Carro"}</span>
                    </button>
                    <button type="button" className="hud-dock-btn" aria-label={settings.voice ? "Desligar voz" : "Ligar voz"} onClick={() => update({ voice: !settings.voice })}>
                      {settings.voice ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5 text-amber" aria-hidden />}
                    </button>
                    <button type="button" className="hud-dock-btn" aria-label="Mais opções" aria-expanded={dockOpen} onClick={() => setDockOpen((v) => !v)}>
                      <MoreHorizontal className="size-5" aria-hidden />
                    </button>
                    {dockOpen && (<>
                    <button type="button" className="hud-dock-btn" aria-label="Falar com a Muse" aria-pressed={copilot} onClick={() => setCopilot((v) => !v)}>
                      <Mic className="size-5" aria-hidden />
                    </button>
                    <button type="button" className="hud-dock-btn" aria-label="Comparar com fotos reais" aria-pressed={street} onClick={() => setStreet((v) => !v)}>
                      <Camera className="size-5" aria-hidden />
                    </button>
                    <button type="button" className="hud-dock-btn" aria-label={trailRecording ? "Parar e salvar gravação de trilha" : "Iniciar gravação de trilha"} aria-pressed={trailRecording} onClick={toggleTrailRecording}>
                      <span className={`text-xs font-extrabold ${trailRecording ? "text-danger" : ""}`}>{trailRecording ? "REC ●" : "REC"}</span>
                    </button>
                    <button type="button" className="hud-dock-btn" aria-label="Registrar alerta" onClick={() => setDialog("report")}>
                      <AlertTriangle className="size-5" aria-hidden />
                    </button>
                    <button type="button" className="hud-dock-btn" aria-label="Compartilhar chegada" onClick={() => setDialog("share")}>
                      <Share2 className="size-5" aria-hidden />
                    </button>
                    <button type="button" className="hud-dock-btn" aria-label={fullscreen ? "Sair da tela inteira" : "Tela inteira"} aria-pressed={fullscreen} onClick={toggleFullscreen}>
                      {fullscreen ? <Minimize className="size-5" aria-hidden /> : <Maximize className="size-5" aria-hidden />}
                    </button>
                    <button
                      type="button"
                      className="hud-dock-btn"
                      aria-label="Salvar rota no celular para navegar sem internet"
                      disabled={savingRoute}
                      onClick={() => route && void saveCurrentRoute(route)}
                    >
                      <Save className="size-5" aria-hidden />
                    </button>
                    </>)}
                    {driver ? (
                      <button type="button" className="hud-dock-btn" aria-label={camera === "chase" ? "Câmera interna" : "Câmera atrás do carro"} aria-pressed={camera === "cockpit"} onClick={() => setCamera((c) => (c === "chase" ? "cockpit" : "chase"))}>
                        <Eye className="size-5" aria-hidden />
                      </button>
                    ) : (
                      !follow && (
                        <button type="button" className="hud-btn bg-route text-night hover:bg-[#7cebf9]" aria-label="Voltar a seguir o carro" onClick={() => setFollow(true)}>
                          <Crosshair className="size-5" aria-hidden />
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
              <div className="space-y-2.5">
                <div className="flex items-end justify-between gap-3">
                  <div className={`gap-2.5 short:flex-row-reverse short:items-center ${street ? "flex flex-row-reverse items-center" : "flex flex-col tight:flex-row-reverse tight:items-center"}`}>
                    {nav.mode === "simulation" && nav.status !== "arrived" && (
                      <div className="pointer-events-auto w-fit">
                        <SimulationBar nav={nav} compact={street} onPause={() => engine.current?.setPaused(!nav.paused)} onRate={(r) => engine.current?.setRate(r)} />
                      </div>
                    )}
                    <Speed nav={nav} />
                  </div>
                  {!street && routePath && (
                    <div className="shrink-0">
                      <RouteRadar path={routePath} at={nav.at} heading={routePath.headingAt(nav.at, 8)} />
                    </div>
                  )}
                </div>
                <div className="pointer-events-auto mx-auto w-full max-w-xl short:max-w-md">
                  <TripBar nav={nav} route={effectiveRoute ?? route} destination={destination?.name ?? "destino"} source={sourceLabel} traffic={liveTraffic ?? result?.traffic ?? null} onEnd={end} />
                </div>
                {driver && !street && (
                  <p className="mx-auto w-fit rounded-full bg-black/35 px-3 py-1 text-[10px] backdrop-blur font-medium text-slate-200 short:hidden">
                    Representação 3D, © OpenStreetMap, OpenFreeMap. Árvores, postes e faixas são ilustrativos.
                  </p>
                )}
              </div>
            </div>
          )}

          {navigating && !online && nav && (
            <div role="status" className="hud-glass absolute top-3 left-1/2 z-20 w-[min(22rem,calc(100%-2rem))] -translate-x-1/2 rounded-3xl px-4 py-2.5 text-center text-amber-100">
              <p className="flex items-center justify-center gap-2 text-sm font-extrabold">
                <WifiOff className="size-4" aria-hidden /> Sem internet — proteção offline ativa
              </p>
              <p className="mt-0.5 text-xs font-semibold text-slate-200">
                Rota salva no celular · faltam {(nav.remainingM / 1000).toFixed(1).replace(".", ",")} km · chegada {new Date(nav.eta).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · radares salvos avisando
              </p>
              {backInfo && nav.offRoute && (
                <p className="mt-1 rounded-full bg-red-600/90 px-3 py-1 text-sm font-extrabold text-white">
                  {backInfo.arrow} Fora da rota: volte {backInfo.dist} m para o caminho destacado
                </p>
              )}
            </div>
          )}

          {navigating && pendingReroute && (
            <div role="alertdialog" aria-label="Autorizar nova rota" className="hud-glass absolute top-24 left-1/2 z-30 w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 rounded-3xl p-4 text-center text-white shadow-[0_12px_36px_rgba(0,0,0,0.45)]">
              <p className="text-base font-extrabold">Você saiu da rota</p>
              <p className="mt-1 text-sm text-slate-200">Quer uma rota nova a partir daqui, ou seguir a rota atual até o final?</p>
              <div className="mt-3 flex justify-center gap-2">
                <button type="button" className="rounded-full bg-emerald-500 px-4 py-2 text-sm font-extrabold text-white"
                  onClick={() => { const p = pendingReroute; setPendingReroute(null); void rerouteRef.current(p); }}>
                  Nova rota
                </button>
                <button type="button" className="rounded-full bg-white/15 px-4 py-2 text-sm font-extrabold text-white"
                  onClick={() => { setPendingReroute(null); rerouteDeclinedUntil.current = Date.now() + 10 * 60 * 1000; voice.current?.say("Seguindo a rota atual até o final. Volte para o caminho destacado.", "guide"); }}>
                  Seguir até o final
                </button>
              </div>
            </div>
          )}

          {currentCity && (navigating || free) && (
            <p role="status" className="hud-glass absolute top-3 left-3 z-20 rounded-full px-4 py-2 text-sm font-extrabold text-white">
              📍 {currentCity}
            </p>
          )}

          {tileProgress && (
            <p role="status" className="hud-glass absolute bottom-32 left-3 z-20 rounded-full px-4 py-2 text-sm font-bold text-white">
              Baixando mapa da rota… {tileProgress.total > 1 ? `${Math.round((tileProgress.done / tileProgress.total) * 100)}%` : ""}
            </p>
          )}

          {!navigating && savedRoute && !resumeDismissed && (
            <div className="hud-glass absolute top-[8.5rem] left-1/2 z-20 w-[min(26rem,calc(100%-2rem))] -translate-x-1/2 rounded-3xl p-4 text-white shadow-[0_12px_36px_rgba(0,0,0,0.45)] short:top-20">
              <p className="text-base font-extrabold">
                Rota salva: para {savedRoute.destination.name}
              </p>
              <p className="mt-1 text-sm text-slate-300">
                {fmtDistance(savedRoute.route.distance)} · {fmtDuration(savedRoute.route.duration)} · salva em{" "}
                {new Date(savedRoute.savedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                {!online ? " · sem internet, navega pelo aparelho" : ""}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={resumeSavedRoute}
                  className="rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-2 text-sm font-extrabold text-[#06223d]"
                >
                  Continuar navegação
                </button>
                <button type="button" onClick={() => void deleteSavedRoute()} className="rounded-full bg-white/10 px-4 py-2 text-sm font-bold text-white">
                  Apagar
                </button>
                <button type="button" onClick={() => setResumeDismissed(true)} className="rounded-full px-3 py-2 text-sm font-semibold text-slate-300">
                  Agora não
                </button>
              </div>
            </div>
          )}

          {!copilot && !museBarOpen && !planPoints && (
            <button
              type="button"
              aria-label="Abrir campo da Muse"
              onClick={() => setMuseBarOpen(true)}
              className="absolute right-3 bottom-32 z-20 flex size-10 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 to-emerald-400 text-lg font-black text-[#06223d] shadow-[0_6px_20px_rgba(0,0,0,0.45)] ring-2 ring-white/40"
            >
              M
              <span className="absolute top-0.5 right-0.5 size-2.5 rounded-full bg-emerald-200 ring-2 ring-[#06223d]/30" aria-hidden />
            </button>
          )}

          {!copilot && museBarOpen && (
            <form
              className="hud-glass absolute right-3 bottom-44 z-20 flex w-[min(19rem,calc(100%-5rem))] items-center gap-1.5 rounded-full py-1 pr-1 pl-3"
              onSubmit={(e) => {
                e.preventDefault();
                setMuseCommand(museField.trim());
                setMuseField("");
                setMuseBarOpen(false);
                setCopilot(true);
              }}
            >
              <span className="size-2 shrink-0 rounded-full bg-emerald-300 shadow-[0_0_10px_rgba(110,231,183,0.9)]" aria-hidden />
              <input
                aria-label="Campo da Muse: peça e ela assume o app"
                value={museField}
                onChange={(e) => setMuseField(e.target.value)}
                placeholder={museAssumes ? "Muse no comando: para onde vamos?" : "Muse, assume aí: para onde vamos?"}
                maxLength={500}
                autoFocus={navigating}
                className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-white outline-none placeholder:text-slate-300"
              />
              <button type="submit" className="shrink-0 rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 px-2.5 py-1 text-xs font-extrabold text-[#06223d]">
                Assumir
              </button>
              {(
                <button
                  type="button"
                  aria-label="Recolher campo da Muse"
                  onClick={() => setMuseBarOpen(false)}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-base font-black text-white"
                >
                  –
                </button>
              )}
            </form>
          )}

          {copilot && (
            <div className="absolute inset-x-0 bottom-0 z-30 h-[72%] overflow-hidden rounded-t-2xl shadow-[0_-6px_18px_rgba(12,16,42,0.45)] sm:inset-y-0 sm:left-auto sm:h-full sm:w-96 sm:rounded-none">
              <CopilotPanel
                getContext={copilotContext}
                navigating={navigating}
                onAction={onAction}
                onAddStop={addStop}
                onGoTo={goTo}
                onUseRoute={useRoute}
                speak={(t) => voice.current?.say(t)}
                onClose={() => setCopilot(false)}
                messages={messages}
                setMessages={setMessages}
                assumes={museAssumes}
                onAssumesChange={(v) => {
                  setMuseAssumes(v);
                  window.localStorage.setItem("nexus-muse-assume", v ? "1" : "0");
                }}
                initialCommand={museCommand}
              />
            </div>
          )}
        </div>
      </div>

      {toast && (
        <p role="status" className="sheet-in fixed inset-x-4 top-4 z-50 mx-auto max-w-md rounded-xl border border-edge bg-raised px-4 py-3 text-center text-base font-semibold">
          {toast}
        </p>
      )}
      {dialog === "report" && nav && (
        <ReportDialog
          signedIn={Boolean(user)}
          simulated={nav.mode === "simulation"}
          position={() => engine.current?.pose ?? null}
          onClose={() => setDialog(null)}
          onDone={(t) => {
            setDialog(null);
            notify(t);
          }}
        />
      )}
      {dialog === "share" && nav && (
        <ShareDialog
          signedIn={Boolean(user)}
          nav={nav}
          destination={destination}
          position={() => engine.current?.pose ?? null}
          token={shareToken}
          onToken={setShareToken}
          onStop={stopShare}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );

  function planner() {
    return (
      <>
      <div className="shrink-0"><WeatherAdvice lat={origin.lat} lng={origin.lng} /></div>
      {active && destination && (
        <div className="shrink-0 px-4 pt-3">
          <button
            type="button"
            disabled={savingRoute}
            onClick={() => void saveCurrentRoute(active)}
            className="flex w-full items-center justify-center gap-2 rounded-full border border-edge bg-raised px-4 py-2.5 text-sm font-extrabold disabled:opacity-60"
          >
            <Save className="size-4" aria-hidden />
            {savingRoute
              ? tileProgress && tileProgress.total > 1
                ? `Baixando mapa da rota… ${Math.round((tileProgress.done / tileProgress.total) * 100)}%`
                : "Salvando rota…"
              : savedRoute?.route.id === active.id
                ? "Rota salva no celular ✓ — salvar de novo"
                : "Salvar rota no celular (navegar sem internet)"}
          </button>
        </div>
      )}
      <RoutePlanner
        origin={origin}
        originIsGps={origin.id === "gps"}
        destination={destination}
        stops={stops}
        settings={settings}
        signedIn={Boolean(user)}
        saved={saved}
        result={result}
        activeId={activeId}
        loading={loading}
        locating={locating}
        error={error}
        pois={pois}
        poiCategory={poiCategory}
        poiLoading={poiLoading}
        onOrigin={setOrigin}
        onLocate={locate}
        onDestination={(p) => {
          setStops([]);
          setDestination(p);
        }}
        onClear={clear}
        onRemoveStop={(id) => setStops((s) => s.filter((x) => x.id !== id))}
        onMoveStop={(id, direction) => setStops((current) => {
          const index = current.findIndex((item) => item.id === id);
          const target = index + direction;
          if (index < 0 || target < 0 || target >= current.length) return current;
          const next = [...current];
          [next[index], next[target]] = [next[target], next[index]];
          return next;
        })}
        onSettings={update}
        voiceOptions={voiceOptions}
        onPick={setActiveId}
        onStart={start}
        onRetry={plan}
        navigating={navigating}
        trailRecording={trailRecording}
        trailProfile={trailProfile}
        onTrailProfile={setTrailProfile}
        trailStats={trailStats}
        trailItems={trailItems}
        waypoints={trailWaypoints}
        compassHeading={compassHeading}
        onToggleRecording={toggleTrailRecording}
        onSaveWaypoint={saveCurrentWaypoint}
        onAddWaypoint={addWaypointToRoute}
        onDeleteWaypoint={removeTrailWaypoint}
        onImportGpx={importGpxFile}
        onExportGpx={exportLastGpx}
        onEnableCompass={enableCompass}
        onPois={loadPois}
        onCitiesRoute={(names, save) => void citiesRoute(names, save)}
        savedRoutes={savedRoutes}
        onResumeSaved={resumeEntry}
        onDeleteSaved={(id) => void deleteSavedRouteFromList(id).then(setSavedRoutes)}
        onAddPoi={pickPoi}
      />
      </>
    );
  }
}

const VIEW_ICONS = { "2d": MapIcon, physical: Mountain, aerial: Building2, driver: CarFront } as const;

function ViewSwitch({ modes, value, onChange }: { modes: ViewMode[]; value: ViewMode; onChange: (v: ViewMode) => void }) {
  return (
    <div role="group" aria-label="Modo do mapa" className="hud-glass flex rounded-full p-1.5">
      {modes.map((m) => {
        const Icon = VIEW_ICONS[m];
        return (
          <button
            key={m}
            type="button"
            aria-pressed={value === m}
            onClick={() => onChange(m)}
            className="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold whitespace-nowrap text-slate-100 transition-all hover:bg-white/15 aria-pressed:bg-gradient-to-r aria-pressed:from-cyan-300 aria-pressed:to-sky-400 aria-pressed:text-[#06223d] aria-pressed:shadow-[0_8px_22px_rgba(56,189,248,0.45)] max-sm:px-2.5"
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="max-sm:hidden">{VIEW_MODES[m]}</span>
            <span className="sm:hidden">{m === "2d" ? "2D" : m === "physical" ? "Físico" : m === "aerial" ? "3D" : "Carro"}</span>
          </button>
        );
      })}
    </div>
  );
}

type PoseGetter = () => { lat: number; lng: number } | null;

function ReportDialog({ signedIn, simulated, position, onClose, onDone }: { signedIn: boolean; simulated: boolean; position: PoseGetter; onClose: () => void; onDone: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Congela o ponto no momento do toque: o carro continua andando.
  const [spot] = useState(position);
  const send = async (type: IncidentType) => {
    if (!spot) return;
    setBusy(true);
    setError("");
    try {
      const hit = await api<PlaceHit | null>(`/api/reverse?lat=${spot.lat}&lng=${spot.lng}`).catch(() => null);
      await api("/api/incidents", { body: { type, severity: 2, lat: spot.lat, lng: spot.lng, address: hit?.name ?? "", hours: type === "obra" ? 24 : 2 } });
      onDone(`${INCIDENT_LABELS[type]} registrado. Obrigado.`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Registrar alerta" onClose={onClose}>
      {!signedIn ? (
        <SignInHint text="Alertas aparecem para outros motoristas, então pedimos uma conta." />
      ) : simulated ? (
        <p className="text-base leading-relaxed">
          Você está em uma simulação, e um alerta daqui enganaria outros motoristas. Para registrar uma ocorrência real, use a página{" "}
          <Link href="/alertas/novo" className="font-semibold underline">
            Alertas
          </Link>
          .
        </p>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-2">
            {Object.entries(INCIDENT_LABELS).map(([k, v]) => (
              <li key={k}>
                <button type="button" disabled={busy} onClick={() => send(k as IncidentType)} className="btn-quiet min-h-16 w-full whitespace-normal">
                  {v}
                </button>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="mt-3 text-danger">
              {error}
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}

function SignInHint({ text }: { text: string }) {
  return (
    <div>
      <p className="mb-4 text-base">{text}</p>
      <Link href="/entrar" className="btn-primary">
        Entrar ou criar conta
      </Link>
    </div>
  );
}

function ShareDialog({
  signedIn,
  nav,
  destination,
  position,
  token,
  onToken,
  onStop,
  onClose,
}: {
  signedIn: boolean;
  nav: NavState;
  destination: PlaceHit | null;
  position: PoseGetter;
  token: string | null;
  onToken: (t: string) => void;
  onStop: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const eta = fmtTime(new Date(nav.eta));
  const url = token ? `${window.location.origin}/t/${token}` : "";
  const text = `${nav.mode === "simulation" ? "[Simulação] " : ""}Estou a caminho de ${destination?.name ?? "meu destino"}. Faltam ${fmtDistance(nav.remainingM)}, chegada prevista às ${eta}.${url ? ` Acompanhe: ${url}` : ""}`;

  const create = async () => {
    const p = position();
    if (!p || !destination) return;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ token: string }>("/api/share", {
        body: {
          destName: destination.name,
          destLat: destination.lat,
          destLng: destination.lng,
          lat: p.lat,
          lng: p.lng,
          remainingM: Math.round(nav.remainingM),
          remainingS: Math.round(nav.remainingS),
          simulated: nav.mode === "simulation",
        },
      });
      onToken(r.token);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Compartilhar chegada" onClose={onClose}>
      <p className="rounded-xl bg-night px-4 py-3 text-base break-words">{text}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className="btn-primary">
          <MessageCircle className="size-5" aria-hidden /> Enviar no WhatsApp
        </a>
        <button
          type="button"
          className="btn-quiet"
          onClick={() =>
            navigator.clipboard
              .writeText(text)
              .then(() => setCopied(true))
              .catch(() => setError("Não consegui copiar. Selecione o texto acima."))
          }
        >
          {copied ? "Copiado" : "Copiar"}
        </button>
      </div>
      <div className="mt-5 border-t border-edge pt-4">
        {token ? (
          <>
            <p className="mb-3 text-base">Link ativo. Quem tiver o endereço vê sua posição até três horas depois da chegada prevista.</p>
            <button type="button" className="btn-danger" onClick={() => void onStop()}>
              Parar de compartilhar
            </button>
          </>
        ) : signedIn ? (
          <>
            <p className="mb-3 text-base">Crie um link para a pessoa acompanhar sua posição em tempo real. Ao criar, você autoriza esse acesso; dá para encerrar quando quiser.</p>
            <button type="button" className="btn-quiet" onClick={create} disabled={busy}>
              {busy ? "Criando…" : "Criar link de acompanhamento"}
            </button>
          </>
        ) : (
          <p className="text-base text-muted">
            <Link href="/entrar" className="font-semibold text-ink underline">
              Entre na conta
            </Link>{" "}
            para incluir um link com sua posição em tempo real.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
