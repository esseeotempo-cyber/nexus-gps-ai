"use client";

import { AlertTriangle, Camera, Crosshair, Eye, MessageCircle, Mic, Share2, Volume2, VolumeX } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "@/lib/client/api";
import { NavEngine, Voice, type Mode, type NavState } from "@/lib/client/engine";
import type { Camera as CameraMode } from "@/lib/client/world";
import { encodePolyline, Path } from "@/lib/geo";
import { fmtDistance, fmtTime, INCIDENT_LABELS } from "@/lib/format";
import { buildFusionSources } from "./FusionBadge";
import { collectRadarAlertEvents } from "@/lib/client/radarAlerts";
import GpsStatus from "./GpsStatus";
import { roadName } from "@/lib/guidance";
import { DEFAULT_SETTINGS, normalizeSettings, VIEW_MODES, type Settings, type ViewMode } from "@/lib/settings";
import type { CopilotAction, Incident, IncidentType, LngLat, PlaceHit, Poi, PoiCategory, RouteOption, RoutesResponse, SpeedCamera, TrafficStatus } from "@/lib/types";
import { TrailRecorder, calculateTrailStats, createGpx, parseGpx, readWaypoints, saveWaypoint, deleteWaypoint, requestCompassPermission, compassReading, saveTrack, listTracks, getTrack, saveOfflineRoute, listOfflineRoutes, getOfflineRoute, deleteOfflineRoute, type TrailStats, type TrailWaypoint, type TrackSummary, type LoggerProfileName, type SavedRouteSummary } from "@/lib/trailmate";
import AppNav from "./AppNav";
import CopilotPanel, { type Message } from "./CopilotPanel";
import Dialog from "./Dialog";
import { ManeuverCard, RoadNotice, RouteRadar, SimulationBar, Speed, TripBar } from "./NavHud";
import RoutePlanner, { type SavedPlace } from "./RoutePlanner";
import StreetPanel, { type StreetTarget } from "./StreetPanel";
import WeatherAdvice from "./WeatherAdvice";

const MapCanvas = dynamic(() => import("./MapCanvas"), { ssr: false });
const DriverView = dynamic(() => import("./DriverView"), { ssr: false });

const START: PlaceHit = { id: "default", name: "Centro, Florianópolis", detail: "Ponto de partida padrão", lat: -27.5949, lng: -48.5482 };
const STORE = "nexus-settings";
const ACTIVE_OFFLINE_ROUTE = "nexus-active-offline-route";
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
  const [speedCameras, setSpeedCameras] = useState<SpeedCamera[]>([]);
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
  const [offlineRoutes, setOfflineRoutes] = useState<SavedRouteSummary[]>([]);
  const [compassHeading, setCompassHeading] = useState<number | null>(null);
  const [compassEnabled, setCompassEnabled] = useState(false);
  const [follow, setFollow] = useState(true);
  const [camera, setCamera] = useState<CameraMode>("chase");
  const [copilot, setCopilot] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [street, setStreet] = useState(false);
  const [dialog, setDialog] = useState<"report" | "share" | null>(null);
  const [toast, setToast] = useState("");
  const [shareToken, setShareToken] = useState<string | null>(null);

  const engine = useRef<NavEngine | null>(null);
  const navRef = useRef<NavState | null>(null);
  const voice = useRef<Voice | null>(null);
  const request = useRef(0);
  const skipFetch = useRef(false);
  const rerouteRef = useRef<(p: LngLat) => Promise<boolean>>(async () => false);
  const navigating = nav !== null && route !== null;
  const lead = settings.adaptive ? Math.min(1.6, settings.lead * learnedLead) : settings.lead;

  const notify = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(t);
  }, [toast]);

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
    void listOfflineRoutes().then((items) => { if (active) setOfflineRoutes(items); }).catch(() => {});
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
    for (const event of collectRadarAlertEvents(nav, speedCameras, radarAlerts.current)) {
      voice.current?.say(event.message, event.priority);
    }
  }, [navigating, nav, speedCameras]);
  useEffect(() => engine.current?.setLead(lead), [lead, routeKey]);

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
          avoidHighways: settings.avoidHighways,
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
  }, [origin, stops, destination, settings.avoidTolls, settings.avoidHighways, settings.profile, applyResult]);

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
    const load = () =>
      api<{ items: Incident[]; traffic: TrafficStatus }>(`/api/incidents?lat=${origin.lat}&lng=${origin.lng}`)
        .then((r) => alive && setNearby(r.items))
        .catch(() => {});
    void load();
    const t = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [origin.lat, origin.lng, navigating]);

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

  const pickPoint = useCallback(async (p: LngLat) => {
    const fallback: PlaceHit = { id: p.join(), name: "Ponto no mapa", detail: "", lng: p[0], lat: p[1] };
    setDestination(fallback);
    try {
      const hit = await api<PlaceHit | null>(`/api/reverse?lat=${p[1]}&lng=${p[0]}`);
      // Mantém o ponto tocado; só o nome vem do endereço.
      if (hit) setDestination((d) => (d === fallback ? { ...fallback, name: hit.name } : d));
    } catch {
      /* o nome genérico basta */
    }
  }, []);

  const active = result?.routes.find((r) => r.id === activeId) ?? null;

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
          onOffRoute: (p) => void rerouteRef.current(p),
          onGpsError: (m) => setToast(m),
        },
        1,
      );
      if (previous) e.inherit(previous);
      engine.current = e;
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
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        e.rerouteFailed();
        notify("Você saiu do trajeto salvo. Sem Internet, o NEXUS mantém a rota original, mas o recálculo automático exige o grafo viário offline.");
        return false;
      }
      try {
        const r = await api<RoutesResponse>("/api/routes", {
          body: { points: [from, ...points], avoidTolls: settings.avoidTolls, avoidHighways: settings.avoidHighways, profile: settings.profile },
        });
        if (engine.current !== e) return false;
        launch(r.routes[0], e.mode, e);
        voice.current?.say("Rota recalculada.");
        return true;
      } catch (err) {
        e.rerouteFailed();
        notify(errorText(err));
        return false;
      }
    },
    [remainingPoints, settings.avoidTolls, settings.avoidHighways, settings.profile, launch, notify],
  );
  useEffect(() => {
    rerouteRef.current = reroute;
  }, [reroute]);

  const persistRouteForResume = useCallback(async () => {
    if (!active || !destination) return;
    const now = new Date().toISOString();
    const id = `resume-${active.id}-${Date.now()}`;
    await saveOfflineRoute({
      id, name: `${origin.name} → ${destination.name}`, savedAt: now,
      origin: { id: origin.id, name: origin.name, lat: origin.lat, lng: origin.lng },
      destination: { id: destination.id, name: destination.name, lat: destination.lat, lng: destination.lng },
      stops: stops.map(({ id: stopId, name, lat, lng }) => ({ id: stopId, name, lat, lng })),
      route: active,
      preferences: { profile: settings.profile, avoidTolls: settings.avoidTolls, avoidHighways: settings.avoidHighways },
    });
    window.localStorage.setItem(ACTIVE_OFFLINE_ROUTE, id);
    setOfflineRoutes(await listOfflineRoutes());
  }, [active, destination, origin, stops, settings.profile, settings.avoidTolls, settings.avoidHighways]);

  const start = useCallback(
    (mode: Mode) => {
      if (!active) return;
      setPois([]);
      setPoiCategory(null);
      setCopilot(false);
      launch(active, mode);
      if (mode === "gps") void persistRouteForResume().catch((error) => notify(error instanceof Error ? `Navegação iniciada, mas não foi possível salvar a retomada: ${error.message}` : "Navegação iniciada, mas não foi possível salvar a retomada."));
      const goal = destination?.name ?? "o destino";
      voice.current?.say(`${mode === "simulation" ? "Simulação" : "Navegação"} para ${goal} iniciada.`);
      acquireWakeLock();
    },
    [active, destination, launch, acquireWakeLock, persistRouteForResume, notify],
  );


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

  const saveCurrentOfflineRoute = useCallback(async () => {
    const selected = result?.routes.find((item) => item.id === activeId);
    if (!destination || !selected) { notify("Calcule e selecione uma rota antes de salvá-la."); return; }
    const now = new Date().toISOString();
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `route-${Date.now()}`;
    try {
      await saveOfflineRoute({
        id, name: `${origin.name} → ${destination.name}`, savedAt: now,
        origin: { id: origin.id, name: origin.name, lat: origin.lat, lng: origin.lng },
        destination: { id: destination.id, name: destination.name, lat: destination.lat, lng: destination.lng },
        stops: stops.map(({ id: stopId, name, lat, lng }) => ({ id: stopId, name, lat, lng })),
        route: selected,
        preferences: { profile: settings.profile, avoidTolls: settings.avoidTolls, avoidHighways: settings.avoidHighways },
      });
      setOfflineRoutes(await listOfflineRoutes());
      notify("Rota salva neste aparelho. Geometria e instruções guardadas localmente.");
    } catch (error) { notify(error instanceof Error ? error.message : "Não foi possível salvar a rota offline."); }
  }, [result, activeId, destination, origin, stops, settings.profile, settings.avoidTolls, settings.avoidHighways, notify]);

  const openOfflineRoute = useCallback(async (id: string) => {
    try {
      const stored = await getOfflineRoute(id);
      if (!stored) { notify("A rota salva não foi encontrada."); return; }
      request.current++;
      skipFetch.current = true;
      setOrigin({ id: stored.origin.id, name: stored.origin.name, detail: "Rota salva neste aparelho", lat: stored.origin.lat, lng: stored.origin.lng });
      setDestination({ id: stored.destination.id, name: stored.destination.name, detail: "Destino da rota salva", lat: stored.destination.lat, lng: stored.destination.lng });
      setStops(stored.stops.map((stop) => ({ ...stop, detail: "Parada salva" })));
      setSettings((current) => ({ ...current, profile: stored.preferences.profile as Settings["profile"], avoidTolls: stored.preferences.avoidTolls, avoidHighways: stored.preferences.avoidHighways }));
      setResult({ routes: [stored.route], traffic: { live: false, sources: [], failed: [] }, warnings: ["Rota carregada do armazenamento local. Trânsito ao vivo indisponível."] });
      setActiveId(stored.route.id);
      setError(""); setPois([]); setPoiCategory(null);
      notify("Rota carregada localmente. Pode iniciar sem Internet.");
    } catch (error) { notify(error instanceof Error ? error.message : "Não foi possível abrir a rota salva."); }
  }, [notify]);

  const removeOfflineRoute = useCallback(async (id: string) => {
    try { await deleteOfflineRoute(id); setOfflineRoutes(await listOfflineRoutes()); notify("Rota removida do aparelho."); }
    catch (error) { notify(error instanceof Error ? error.message : "Não foi possível excluir a rota."); }
  }, [notify]);

  useEffect(() => {
    let id = "";
    try { id = window.localStorage.getItem(ACTIVE_OFFLINE_ROUTE) ?? ""; } catch { /* armazenamento indisponível */ }
    const restore = window.setTimeout(() => {
      if (id) void openOfflineRoute(id);
    }, 0);
    return () => window.clearTimeout(restore);
  }, [openOfflineRoute]);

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
    if (user && settings.recordDrives && e.mode === "gps" && summary.distanceM > 500)
      api("/api/drives", { body: { destName: destination?.name ?? "Destino", ...summary } })
        .then(() => notify("Resumo da viagem gravado."))
        .catch(() => {});
    if (shareToken && arrived)
      void api(`/api/share/${shareToken}`, { method: "PATCH", body: { lat: e.pose.lat, lng: e.pose.lng, remainingM: 0, remainingS: 0, arrived: true } }).catch(() => {});
    else void stopShare();
    setShareToken(null);
    try { window.localStorage.removeItem(ACTIVE_OFFLINE_ROUTE); } catch { /* armazenamento indisponível */ }
    engine.current = null;
    navRef.current = null;
    setNav(null);
    setRoute(null);
    setStreet(false);
    if (arrived) clear();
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
      avoidHighways: settings.avoidHighways,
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
  }, [active, origin, destination, settings.avoidTolls, settings.avoidHighways, settings.profile]);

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
      else end();
    },
    [applyResult, update, end],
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
    },
    [launch, onAction],
  );

  const addStop = useCallback(
    async (p: Poi) => {
      if (stops.length >= 6) return notify("Use no máximo 6 paradas.");
      const e = engine.current;
      if (!e) {
        setPois([]);
        setPoiCategory(null);
        setStops((s) => [...s.filter((x) => x.id !== p.id), p]);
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
  const mapIncidents = route ? route.incidents : (active?.incidents ?? (nearby.length ? nearby : NO_INCIDENTS));
  const driver = navigating && settings.view === "driver";
  const modes = (navigating ? ["2d", "physical", "aerial", "driver"] : ["2d", "physical", "aerial"]) as ViewMode[];
  const shownView: ViewMode = !navigating && settings.view === "driver" ? "aerial" : settings.view;

  return (
    <div className="flex h-dvh flex-col-reverse overflow-hidden wide:flex-row">
      <h1 className="sr-only">NEXUS GPS AI</h1>
      {!navigating && <AppNav signedIn={Boolean(user)} />}

      {!navigating && (
        <aside aria-label="Planejar rota" className="z-20 flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain touch-pan-y [webkit-overflow-scrolling:touch] bg-panel max-lg:rounded-t-2xl wide:flex-none wide:max-h-none wide:w-96 wide:rounded-none wide:border-r wide:border-edge short:w-80">
          {planner()}
        </aside>
      )}

      <div className={`map-pane relative flex min-h-[55dvh] min-w-0 flex-1 overflow-hidden lg:min-h-screen ${!navigating ? "max-lg:h-[32dvh]" : "max-lg:h-full"} ${street ? "flex-col short:flex-row lg:flex-row" : ""}`}>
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
            destination={destPoint}
            stops={stopPoints}
            routes={mapRoutes}
            activeId={route?.id ?? activeId}
            incidents={mapIncidents}
            pois={pois}
            engine={engine}
            navigating={navigating}
            follow={follow}
            onUnfollow={() => setFollow(false)}
            onPickRoute={setActiveId}
            onPickPoi={pickPoi}
            onPickPoint={pickPoint}
            onSpeedCameras={setSpeedCameras}
          />
          {driver && <DriverView engine={engine} nav={navRef} routeKey={routeKey} camera={camera} />}

          {!navigating && (
            <>
              <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-2">
                <ViewSwitch modes={modes} value={shownView} onChange={(view) => update({ view: view === "aerial" ? "driver" : view })} />
                <button type="button" className="hud-btn" aria-label="Fotos reais da rua" aria-pressed={street} onClick={() => setStreet((v) => !v)}>
                  <Camera className="size-5" aria-hidden />
                </button>
                <button type="button" className="hud-btn" aria-label="Abrir copiloto" aria-pressed={copilot} onClick={() => setCopilot((v) => !v)}>
                  <Mic className="size-5" aria-hidden />
                </button>
              </div>
            </>
          )}

          {navigating && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3 *:pointer-events-none lg:p-4">
              <div className="flex items-start justify-between gap-3">
                <div className={`pointer-events-auto space-y-2 short:max-w-72 ${street ? "w-[min(23rem,calc(100%-7.5rem))]" : "w-[min(23rem,calc(100%-4.25rem))] tight:w-[min(23rem,calc(100%-7.5rem))]"}`}>
                  <ManeuverCard nav={nav} compact />
                  <RoadNotice nav={nav} route={route} />
                  <GpsStatus nav={nav} compact onRetry={() => engine.current?.retryGps()} />
                </div>
                <div className="pointer-events-auto flex flex-col items-end gap-2">
                  <div className={`hidden ${street ? "xl:block" : "sm:block"}`}>
                    <ViewSwitch modes={modes} value={settings.view} onChange={(view) => update({ view })} />
                  </div>
                  <div className={`gap-2 ${driver ? "grid grid-cols-2" : street ? "grid grid-cols-2" : "flex flex-col tight:grid tight:grid-cols-2"}`}>
                    <button type="button" className={`hud-btn ${street ? "xl:hidden" : "sm:hidden"}`} aria-label={`Trocar visão. Atual: ${VIEW_MODES[settings.view]}`} onClick={() => update({ view: modes[(modes.indexOf(settings.view) + 1) % modes.length] })}>
                      <span className="text-sm font-extrabold">{settings.view === "2d" ? "2D" : settings.view === "physical" ? "Físico" : settings.view === "aerial" ? "3D" : "Carro"}</span>
                    </button>
                    <button type="button" className="hud-btn" aria-label={settings.voice ? "Desligar voz" : "Ligar voz"} onClick={() => update({ voice: !settings.voice })}>
                      {settings.voice ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5 text-amber" aria-hidden />}
                    </button>
                    <button type="button" className="hud-btn" aria-label="Falar com o copiloto" aria-pressed={copilot} onClick={() => setCopilot((v) => !v)}>
                      <Mic className="size-5" aria-hidden />
                    </button>
                    <button type="button" className="hud-btn" aria-label="Comparar com fotos reais" aria-pressed={street} onClick={() => setStreet((v) => !v)}>
                      <Camera className="size-5" aria-hidden />
                    </button>
                    <button type="button" className="hud-btn" aria-label={trailRecording ? "Parar e salvar gravação de trilha" : "Iniciar gravação de trilha"} aria-pressed={trailRecording} onClick={toggleTrailRecording}>
                      <span className={`text-xs font-extrabold ${trailRecording ? "text-danger" : ""}`}>{trailRecording ? "REC ●" : "REC"}</span>
                    </button>
                    <button type="button" className="hud-btn" aria-label="Registrar alerta" onClick={() => setDialog("report")}>
                      <AlertTriangle className="size-5" aria-hidden />
                    </button>
                    <button type="button" className="hud-btn" aria-label="Compartilhar chegada" onClick={() => setDialog("share")}>
                      <Share2 className="size-5" aria-hidden />
                    </button>
                    {driver ? (
                      <button type="button" className="hud-btn" aria-label={camera === "chase" ? "Câmera interna" : "Câmera atrás do carro"} aria-pressed={camera === "cockpit"} onClick={() => setCamera((c) => (c === "chase" ? "cockpit" : "chase"))}>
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
                <div className="pointer-events-auto max-w-xl short:max-w-md">
                  <TripBar nav={nav} route={route} destination={destination?.name ?? "destino"} source={sourceLabel} live={result?.traffic.live ?? null} onEnd={end} />
                </div>
                {driver && !street && (
                  <p className="w-fit rounded bg-night/75 px-2 py-0.5 text-xs text-muted short:hidden">
                    Representação 3D, © OpenStreetMap, OpenFreeMap. Árvores, postes e faixas são ilustrativos.
                  </p>
                )}
              </div>
            </div>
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
        offlineRoutes={offlineRoutes}
        onSaveOfflineRoute={saveCurrentOfflineRoute}
        onOpenOfflineRoute={openOfflineRoute}
        onDeleteOfflineRoute={removeOfflineRoute}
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
        onAddPoi={pickPoi}
      />
      </>
    );
  }
}

function ViewSwitch({ modes, value, onChange }: { modes: ViewMode[]; value: ViewMode; onChange: (v: ViewMode) => void }) {
  return (
    <div role="group" aria-label="Modo do mapa" className="flex rounded-full bg-panel p-1 shadow-[0_3px_10px_rgba(12,16,42,0.45)]">
      {modes.map((m) => (
        <button key={m} type="button" aria-pressed={value === m} onClick={() => onChange(m)} className="h-10 rounded-full px-4 text-sm font-semibold whitespace-nowrap hover:bg-raised aria-pressed:bg-route aria-pressed:text-night">
          {VIEW_MODES[m]}
        </button>
      ))}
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
