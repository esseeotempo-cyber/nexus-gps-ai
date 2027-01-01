"use client";

import maplibregl, { type GeoJSONSource, type Map as MapLibre, type Marker } from "maplibre-gl";
import { memo, useEffect, useRef, useState, type RefObject } from "react";
import type { NavEngine } from "@/lib/client/engine";
import { localMapStyle, mapStyle } from "@/lib/client/mapStyle";
import { chooseLocalMap, loadLocalMap, type LocalMap } from "@/lib/client/offlineMapTiles";
import { MAP_UPDATED_EVENT } from "@/lib/client/offlineStore";
import { INCIDENT_LABELS, SEVERITY_LABELS } from "@/lib/format";
import type { Incident, LngLat, Poi, RouteOption, SpeedCamera } from "@/lib/types";

type Props = {
  view: "2d" | "physical" | "aerial";
  hidden?: boolean;
  origin: LngLat;
  destination: LngLat | null;
  stops: LngLat[];
  routes: RouteOption[];
  activeId: string | null;
  incidents: Incident[];
  pois: Poi[];
  engine: RefObject<NavEngine | null>;
  navigating: boolean;
  follow: boolean;
  onUnfollow: () => void;
  onPickRoute: (id: string) => void;
  onPickPoi: (poi: Poi) => void;
  onPickPoint: (p: LngLat) => void;
  onSpeedCameras: (items: SpeedCamera[]) => void;
  /** Radares da rota salva no aparelho: usados sem internet. */
  savedSpeedCameras?: SpeedCamera[];
  /** Modo livre: posição do GPS sem rota, para o mapa seguir o carro. */
  freePos?: { lng: number; lat: number; heading: number; speedKmh: number } | null;
  /** Planejar ligando pontos: toques viram pontos numerados ligados por linha. */
  planPoints?: LngLat[] | null;
};

const empty = { type: "FeatureCollection" as const, features: [] };

const line = (coords: LngLat[], id: string) => ({
  type: "Feature" as const,
  properties: { id },
  geometry: { type: "LineString" as const, coordinates: coords },
});

function dot(className: string, text = ""): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  el.textContent = text;
  return el;
}

const PIN = "grid size-8 place-items-center rounded-full border-2 border-white text-sm font-extrabold shadow-lg";

function vehicleElement(): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "grid size-[84px] place-items-center pointer-events-none";
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", "Posição e direção do veículo");
  // Carro visto de cima, desenhado em SVG: pintura azul metálica com
  // degradê, vidros escuros, teto, rodas, espelhos e faróis. A frente
  // aponta para o norte (topo); o MapLibre aplica o heading do GPS.
  el.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84" viewBox="0 0 128 128" aria-hidden="true" style="display:block;width:84px;height:84px;overflow:visible;filter:drop-shadow(0 6px 8px rgba(2,12,32,.45))">
    <defs>
      <linearGradient id="paint" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#0369a1"/><stop offset=".28" stop-color="#38bdf8"/>
        <stop offset=".52" stop-color="#bae6fd"/><stop offset=".78" stop-color="#0284c7"/>
        <stop offset="1" stop-color="#075985"/>
      </linearGradient>
      <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#164e63"/><stop offset=".5" stop-color="#0b2536"/>
        <stop offset="1" stop-color="#155e75"/>
      </linearGradient>
    </defs>
    <ellipse cx="64" cy="104" rx="34" ry="9" fill="#020617" opacity=".28"/>
    <path d="M64 2 50 24h28L64 2Z" fill="#facc15" stroke="#713f12" stroke-width="2" stroke-linejoin="round"/>
    <rect x="30" y="34" width="9" height="20" rx="4" fill="#111827"/>
    <rect x="89" y="34" width="9" height="20" rx="4" fill="#111827"/>
    <rect x="30" y="84" width="9" height="20" rx="4" fill="#111827"/>
    <rect x="89" y="84" width="9" height="20" rx="4" fill="#111827"/>
    <path d="M64 14c13 0 21 7 24 19l4 34c1 15-1 34-7 42-3 5-9 7-21 7s-18-2-21-7c-6-8-8-27-7-42l4-34c3-12 11-19 24-19Z" fill="url(#paint)" stroke="#082f49" stroke-width="3"/>
    <path d="M45 44c2-8 8-13 19-13s17 5 19 13l3 13H42l3-13Z" fill="url(#glass)"/>
    <path d="M43 60h42l2 22H41l2-22Z" fill="#0ea5e9" opacity=".9"/>
    <path d="M45 64h38l1 14H44l1-14Z" fill="#7dd3fc" opacity=".55"/>
    <path d="M42 86h44l-3 12c-1 4-6 6-19 6s-18-2-19-6l-3-12Z" fill="url(#glass)"/>
    <path d="M38 38l-8 4 2 9 8-2M90 38l8 4-2 9-8-2" fill="#0369a1" stroke="#082f49" stroke-width="2"/>
    <path d="M43 25c4-3 9-4 13-4M72 21c4 0 9 1 13 4" stroke="#fef9c3" stroke-width="5" stroke-linecap="round" fill="none"/>
    <path d="M44 108h16M68 108h16" stroke="#ef4444" stroke-width="5" stroke-linecap="round"/>
    <path d="M64 60v20" stroke="#e0f2fe" stroke-width="2" opacity=".5"/>
  </svg>`;
  return el;
}


/** Fontes e camadas do app; precisam ser recriadas sempre que o estilo do mapa-base troca. */
function addOverlays(m: MapLibre) {
  m.addSource("alts", { type: "geojson", data: empty });
  m.addSource("done", { type: "geojson", data: empty });
  m.addSource("main", { type: "geojson", data: empty });
  m.addSource("nav-active", { type: "geojson", data: empty });
  m.addSource("traffic-live", { type: "geojson", data: empty });
  m.addSource("plan-points", { type: "geojson", data: empty });
  m.addLayer({
    id: "traffic-live-case",
    type: "line",
    source: "traffic-live",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#ffffff",
      "line-opacity": 0.88,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 15, 5, 18, 8],
    },
  }, "buildings");
  m.addLayer({
    id: "traffic-live-line",
    type: "line",
    source: "traffic-live",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["match", ["get", "severity"], 3, "#dc2626", 2, "#f97316", "#eab308"],
      "line-opacity": 0.96,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 15, 4, 18, 7],
    },
  }, "buildings");
  const add = (id: string, source: string, color: string, w: number, opacity = 1) =>
    m.addLayer(
      {
        id,
        type: "line",
        source,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": color,
          "line-opacity": opacity,
          "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 8, w * 0.6, 14, w, 18, w * 2.4],
        },
      },
      "buildings",
    );
  add("alts-case", "alts", "#ffffff", 10);
  add("alts-line", "alts", "#a78bfa", 4.5);
  add("done-line", "done", "#aab6c0", 6);
  add("main-case", "main", "#0b3d91", 14);
  add("main-line", "main", "#1d6ff2", 8.5);
  // Camada exclusiva da navegação ativa: não altera a rota de pré-visualização nem o mapa-base.
  m.addLayer({
    id: "plan-points-line",
    type: "line",
    source: "plan-points",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#f59e0b", "line-width": 4, "line-dasharray": [1.6, 1.2], "line-opacity": 0.95 },
  }, "buildings");
  add("nav-active-case", "nav-active", "#0b3d91", 16, 0.98);
  add("nav-active-line", "nav-active", "#1d6ff2", 9.5, 0.98);
  // Flechas luminosas no trajeto: guiam o olhar sem cobrir a navegação.
  if (!m.hasImage("glow-arrow")) {
    const c = document.createElement("canvas");
    c.width = 48; c.height = 48;
    const g = c.getContext("2d");
    if (g) {
      g.shadowColor = "#67e8f9";
      g.shadowBlur = 12;
      g.beginPath();
      g.moveTo(38, 24); g.lineTo(14, 8); g.lineTo(20, 24); g.lineTo(14, 40);
      g.closePath();
      g.fillStyle = "#ecfeff";
      g.fill();
      g.strokeStyle = "#0891b2";
      g.lineWidth = 3;
      g.stroke();
      m.addImage("glow-arrow", g.getImageData(0, 0, 48, 48), { pixelRatio: 2 });
    }
  }
  m.addLayer({
    id: "glow-arrows",
    type: "symbol",
    source: "nav-active",
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 110,
      "icon-image": "glow-arrow",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 14, 0.55, 18, 0.95],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: { "icon-opacity": 0.9 },
  });
}

function tileX(lng: number, zoom: number) {
  return Math.floor(((lng + 180) / 360) * 2 ** zoom);
}
function tileY(lat: number, zoom: number) {
  const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * 2 ** zoom);
}

function MapCanvas(props: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const ready = useRef(false);
  const fallbackRequested = useRef(false);
  const latest = useRef(props);
  const markers = useRef<Marker[]>([]);
  const speedCameraMarkers = useRef<Marker[]>([]);
  const [speedCameras, setSpeedCameras] = useState<SpeedCamera[]>([]);
  const vehicle = useRef<Marker | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineStatus, setOfflineStatus] = useState("");
  const [created, setCreated] = useState(false);
  const [styleEpoch, setStyleEpoch] = useState(0);
  const [usingLocal, setUsingLocal] = useState(false);
  const fitted = useRef<{ routes: RouteOption[]; activeId: string | null } | null>(null);
  useEffect(() => {
    latest.current = props;
  });

  // Inicialização única.
  useEffect(() => {
    const container = box.current;
    if (!container) return;
    let disposed = false;
    let dispose = () => {};
    const start = (initial: LocalMap | null) => {
    const p = latest.current;
    let local = initial;
    let active = chooseLocalMap(local, p.origin);
    const styleFor = (next: LocalMap | null) => (next ? localMapStyle(next.url, window.location.origin) : mapStyle);
    setUsingLocal(Boolean(active));
    const m = new maplibregl.Map({
      container,
      style: styleFor(active),
      center: p.origin,
      zoom: 15.2,
      pitch: p.view === "aerial" ? 58 : 0,
      bearing: p.view === "aerial" ? -24 : 0,
      maxPitch: 68,
      canvasContextAttributes: { antialias: true },
      attributionControl: { compact: true },
      dragRotate: true,
    });
    map.current = m;
    setCreated(true);
    const applyMapSource = (force = false) => {
      const center = m.getCenter();
      const next = chooseLocalMap(local, [center.lng, center.lat]);
      if (!force && next?.url === active?.url) return;
      active = next;
      ready.current = false;
      fallbackRequested.current = false;
      setUsingLocal(Boolean(next));
      m.setStyle(styleFor(next), { diff: false });
    };
    const reload = () => {
      void loadLocalMap().then((next) => {
        if (disposed) return;
        local = next;
        applyMapSource(true);
      });
    };
    const reselect = () => applyMapSource();
    window.addEventListener(MAP_UPDATED_EVENT, reload);
    window.addEventListener("online", reselect);
    window.addEventListener("offline", reselect);
    m.on("moveend", reselect);
    const activateOnlineFallback = () => {
      fallbackRequested.current = true;
      // O estilo principal continua ativo; a camada raster fica por baixo
      // das rotas e marcadores, cobrindo a falha dos tiles vetoriais.
      if (m.getLayer("online-fallback")) {
        try {
          m.setLayoutProperty("online-fallback", "visibility", "visible");
        } catch {
          // O estilo ainda pode estar sendo aplicado; o evento load tentará novamente.
        }
      }
    };
    m.on("error", (event) => {
      const sourceId = (event as { sourceId?: string }).sourceId;
      if (sourceId !== "osm") return;
      if (!active) activateOnlineFallback();
      else if (navigator.onLine) {
        // O pacote local falhou na leitura: volta ao mapa online.
        local = null;
        applyMapSource();
      }
    });
    m.on("style.load", () => {
      addOverlays(m);
      ready.current = true;
      setLoaded(true);
      setStyleEpoch((epoch) => epoch + 1);
    });
    m.on("load", () => {
      m.resize();
      if (fallbackRequested.current) activateOnlineFallback();
    });
    m.on("click", (e) => {
      if (latest.current.planPoints && !latest.current.navigating) latest.current.onPickPoint([e.lngLat.lng, e.lngLat.lat]);
    });
    m.on("click", "alts-line", (e) => {
      if (latest.current.planPoints) return; // ligando pontos: toque é ponto, não troca de rota
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) latest.current.onPickRoute(id);
    });
    m.on("mouseenter", "alts-line", () => (m.getCanvas().style.cursor = "pointer"));
    m.on("mouseleave", "alts-line", () => (m.getCanvas().style.cursor = ""));
    const unfollow = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent && latest.current.navigating) latest.current.onUnfollow();
    };
    m.on("dragstart", unfollow);
    m.on("rotatestart", unfollow);
    m.on("wheel", unfollow);

    // Toque longo ou botão direito escolhe um ponto no mapa.
    const pick = (lng: number, lat: number) => {
      if (!latest.current.navigating) latest.current.onPickPoint([lng, lat]);
    };
    m.on("contextmenu", (e) => pick(e.lngLat.lng, e.lngLat.lat));
    let hold: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => clearTimeout(hold);
    m.on("touchstart", (e) => {
      cancel();
      if (e.points.length === 1) hold = setTimeout(() => pick(e.lngLat.lng, e.lngLat.lat), 650);
    });
    m.on("touchend", cancel);
    m.on("touchmove", cancel);

    const sizes = new ResizeObserver(() => { cachedH = container.clientHeight; m.resize(); });
    sizes.observe(container);

    let frame = 0;
    let lastTrim = 0;
    let lastTrimAt = -1;
    let last = performance.now();
    let cachedH = container.clientHeight;
    let lastCam = { lng: 0, lat: 0, bearing: -999, zoom: -1 };
    let lastArrowPulse = 0;
    let dispFree: { lng: number; lat: number; heading: number } | null = null;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(0.5, (now - last) / 1000);
      last = now;
      const { engine, navigating, follow, hidden, view, freePos } = latest.current;
      const e = engine.current;
      if (freePos && !hidden && ready.current) {
        // Interpola entre fixes (~1 Hz) para o carro deslizar, não pular.
        if (!dispFree) dispFree = { ...freePos };
        const kf = 1 - Math.exp(-dt * 4);
        dispFree.lng += (freePos.lng - dispFree.lng) * kf;
        dispFree.lat += (freePos.lat - dispFree.lat) * kf;
        const dh = ((freePos.heading - dispFree.heading + 540) % 360) - 180;
        dispFree.heading = (dispFree.heading + dh * kf + 360) % 360;
        vehicle.current?.setLngLat([dispFree.lng, dispFree.lat]).setRotation(dispFree.heading);
        if (follow) {
          const zoom = (view === "aerial" ? 18 : 17.2) - Math.min(1.25, freePos.speedKmh / 3.6 / 24);
          const moved = Math.abs(dispFree.lng - lastCam.lng) + Math.abs(dispFree.lat - lastCam.lat);
          if (moved > 1e-7 || Math.abs(dispFree.heading - lastCam.bearing) > 0.05 || Math.abs(zoom - lastCam.zoom) > 0.01) {
            lastCam = { lng: dispFree.lng, lat: dispFree.lat, bearing: dispFree.heading, zoom };
            m.jumpTo({
              center: [dispFree.lng, dispFree.lat],
              bearing: dispFree.heading,
              pitch: view === "aerial" ? 60 : 0,
              zoom,
              padding: { top: cachedH * (view === "aerial" ? 0.42 : 0.34), bottom: 0, left: 0, right: 0 },
            });
          }
        }
        return;
      }
      if (!freePos) dispFree = null;
      if (!navigating || !e || hidden || !ready.current) return;
      // Flechas indicativas animadas: pulso de luz ao longo da rota.
      if (now - lastArrowPulse > 120 && m.getLayer("glow-arrows")) {
        lastArrowPulse = now;
        m.setPaintProperty("glow-arrows", "icon-opacity", 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(now / 260)));
      }
      const { lng, lat, heading, speed, at } = e.pose;
      vehicle.current?.setLngLat([lng, lat]).setRotation(heading);
      if (follow) {
        const zoomTarget = (view === "aerial" ? 18.3 : 17.2) - Math.min(1.25, speed / 24);
        const zoom = Math.abs(zoomTarget - lastCam.zoom) > 2 || lastCam.zoom < 0
          ? zoomTarget
          : lastCam.zoom + (zoomTarget - lastCam.zoom) * (1 - Math.exp(-dt * 2.5));
        const moved = Math.abs(lng - lastCam.lng) + Math.abs(lat - lastCam.lat);
        // Parado ou quase: não redesenha o mapa inteiro à toa.
        if (moved > 1e-7 || Math.abs(heading - lastCam.bearing) > 0.05 || Math.abs(zoom - lastCam.zoom) > 0.005) {
          lastCam = { lng, lat, bearing: heading, zoom };
          m.jumpTo({
            center: [lng, lat],
            bearing: heading,
            pitch: view === "aerial" ? 60 : 0,
            zoom,
            padding: { top: cachedH * (view === "aerial" ? 0.42 : 0.34), bottom: 0, left: 0, right: 0 },
          });
        }
      }
      // Recortar a rota é caro (milhares de pontos): só a cada 1,5 s e 20 m andados.
      if (now - lastTrim > 1500 && Math.abs(at - lastTrimAt) > 20) {
        lastTrim = now;
        lastTrimAt = at;
        (m.getSource("nav-active") as GeoJSONSource | undefined)?.setData(line(e.path.slice(at, e.path.length), "nav-active"));
      }
    };
    frame = requestAnimationFrame(loop);
    dispose = () => {
      window.removeEventListener(MAP_UPDATED_EVENT, reload);
      window.removeEventListener("online", reselect);
      window.removeEventListener("offline", reselect);
      cancelAnimationFrame(frame);
      cancel();
      sizes.disconnect();
      ready.current = false;
      fallbackRequested.current = false;
      m.remove();
      map.current = null;
      setCreated(false);
      setLoaded(false);
    };
    };
    // O mapa só é criado depois de saber se há pacote local, para não pedir nada à rede sem precisar.
    void loadLocalMap().then((local) => {
      if (!disposed) start(local);
    });
    return () => {
      disposed = true;
      dispose();
    };
  }, []);

  const { view, routes, activeId, destination, origin, stops, incidents, pois, navigating, hidden } = props;

  // Modo 2D ou aéreo com relevo e edifícios.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !m.getLayer("buildings")) return;
      const aerial = view === "aerial";
      const physical = view === "physical";
      m.setLayoutProperty("buildings", "visibility", aerial ? "visible" : "none");
      if (m.getLayer("hills")) m.setLayoutProperty("hills", "visibility", aerial || physical ? "visible" : "none");
      // O modo físico destaca o relevo em 2D; o modo aéreo mantém a perspectiva 3D.
      m.setTerrain((aerial || physical) && !navigating && m.getSource("dem") ? { source: "dem", exaggeration: physical ? 1.35 : 1.15 } : null);
      if (!navigating) m.easeTo({ pitch: aerial ? 58 : 0, bearing: aerial ? m.getBearing() || -24 : 0, duration: 600 });
  }, [view, loaded, navigating, styleEpoch]);

  // Rotas.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !m.getSource("alts")) return;
      const active = routes.find((r) => r.id === activeId);
      const alts = navigating ? [] : routes.filter((r) => r.id !== activeId);
      (m.getSource("alts") as GeoJSONSource).setData({ type: "FeatureCollection", features: alts.map((r) => line(r.coords, r.id)) });
      (m.getSource("main") as GeoJSONSource).setData(active && !navigating ? line(active.coords, active.id) : empty);
      (m.getSource("nav-active") as GeoJSONSource).setData(navigating && active ? line(active.coords, active.id) : empty);
      (m.getSource("done") as GeoJSONSource).setData(navigating && active ? line(active.coords, active.id) : empty);
      // Trocar o mapa-base redesenha a rota, mas não move a câmera de novo.
      const sameRoute = fitted.current?.routes === routes && fitted.current.activeId === activeId;
      fitted.current = { routes, activeId };
      if (active && !navigating && !sameRoute) {
        const b = new maplibregl.LngLatBounds();
        for (const r of routes) for (let i = 0; i < r.coords.length; i += 8) b.extend(r.coords[i]);
        b.extend(active.coords[active.coords.length - 1]);
        const { clientWidth: w, clientHeight: h } = m.getContainer();
        m.fitBounds(b, {
          padding: w > 640 && h > 420 ? 80 : { top: Math.min(70, h * 0.2), bottom: 34, left: 34, right: 70 },
          pitch: latest.current.view === "aerial" ? 48 : 0,
          bearing: 0,
          duration: 900,
          maxZoom: 16,
        });
      }
  }, [routes, activeId, navigating, loaded, styleEpoch]);

  // Sem rota, o mapa acompanha a origem escolhida.
  const [oLng, oLat] = origin;
  useEffect(() => {
    if (!latest.current.routes.length && !latest.current.navigating) map.current?.easeTo({ center: [oLng, oLat], duration: 700 });
  }, [oLng, oLat]);

  // Trechos de congestionamento recebidos dos feeds de tráfego já configurados.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !m.getSource("traffic-live")) return;
    const features = incidents
      .filter((incident) => incident.path && incident.path.length >= 2)
      .map((incident) => ({
        type: "Feature" as const,
        properties: { id: incident.id, severity: incident.severity },
        geometry: { type: "LineString" as const, coordinates: incident.path! },
      }));
    (m.getSource("traffic-live") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features,
    });
  }, [incidents, loaded, styleEpoch]);

  // Radares OSM consultados somente para a geometria da rota ativa.
  useEffect(() => {
    const active = routes.find((route) => route.id === activeId);
    if (!active || active.coords.length < 2) {
      speedCameraMarkers.current.forEach((marker) => marker.remove());
      speedCameraMarkers.current = [];
      latest.current.onSpeedCameras([]);
      return;
    }
    // Sem internet, os radares salvos com a rota continuam no mapa e alertando.
    if (!navigator.onLine && latest.current.savedSpeedCameras?.length) {
      setSpeedCameras(latest.current.savedSpeedCameras);
      latest.current.onSpeedCameras(latest.current.savedSpeedCameras);
      return;
    }
    const controller = new AbortController();
    const coords = active.coords.length > 12000
      ? active.coords.filter((_, index) => index % Math.ceil(active.coords.length / 12000) === 0)
      : active.coords;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = (attempt: number) => {
      void fetch("/api/speed-cameras", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-nexus-app": "1" },
        body: JSON.stringify({ coords }),
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("Não foi possível carregar os radares.");
          return response.json() as Promise<SpeedCamera[]>;
        })
        .then((items) => { setSpeedCameras(items); latest.current.onSpeedCameras(items); })
        .catch((error: unknown) => {
          if (error instanceof Error && error.name === "AbortError") return;
          // Overpass oscila: tenta de novo antes de desistir dos radares.
          if (attempt < 2) {
            retry = setTimeout(() => load(attempt + 1), 5000 * (attempt + 1));
            return;
          }
          const fallback = latest.current.savedSpeedCameras ?? [];
          setSpeedCameras(fallback);
          latest.current.onSpeedCameras(fallback);
        });
    };
    load(0);
    return () => { controller.abort(); if (retry) clearTimeout(retry); };
  }, [routes, activeId]);

  // Overlay independente de radares: não altera rotas, tiles nem marcadores existentes.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    speedCameraMarkers.current.forEach((marker) => marker.remove());
    speedCameraMarkers.current = [];
    for (const camera of speedCameras) {
      const el = document.createElement("div");
      el.className =
        "grid min-w-9 place-items-center rounded-full border-[3px] border-red-600 bg-white px-1.5 py-1 text-[11px] leading-none font-black text-slate-900 shadow-[0_10px_24px_rgba(2,12,32,0.45)]";
      el.textContent = camera.maxspeed ?? "📷";
      el.setAttribute("aria-label", camera.maxspeed
        ? `Radar de velocidade, limite ${camera.maxspeed}`
        : "Radar de velocidade");
      const popup = document.createElement("div");
      popup.className = "text-sm text-night";
      const title = document.createElement("strong");
      title.textContent = camera.name;
      const detail = document.createElement("div");
      detail.textContent = camera.maxspeed ? `Limite mapeado: ${camera.maxspeed}` : "Limite não informado no OpenStreetMap";
      const source = document.createElement("div");
      source.textContent = "Fonte: OpenStreetMap";
      popup.append(title, detail, source);
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([camera.lng, camera.lat])
        .setPopup(new maplibregl.Popup({ offset: 16, closeButton: false }).setDOMContent(popup))
        .addTo(m);
      speedCameraMarkers.current.push(marker);
    }
    return () => {
      speedCameraMarkers.current.forEach((marker) => marker.remove());
      speedCameraMarkers.current = [];
    };
  }, [speedCameras, loaded]);

  // Marcadores.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((x) => x.remove());
    markers.current = [];
    const put = (el: HTMLElement, at: LngLat, anchor: "center" | "bottom" = "center") => {
      const mk = new maplibregl.Marker({ element: el, anchor }).setLngLat(at).addTo(m);
      markers.current.push(mk);
      return mk;
    };
    if (!navigating && !props.planPoints) put(dot("size-5 rounded-full border-4 border-white bg-route shadow-lg"), origin);
    (props.planPoints ?? []).forEach((pt, i) =>
      put(dot(`${PIN} ${i === 0 ? "bg-emerald-500" : "bg-amber-500"} text-white`, String(i + 1)), pt),
    );
    stops.forEach((s, i) => put(dot(`${PIN} bg-raised text-white`, String(i + 1)), s));
    if (destination) {
      const el = document.createElement("div");
      el.innerHTML =
        '<svg width="36" height="46" viewBox="0 0 36 46" aria-hidden="true"><path d="M18 45C18 45 34 27 34 17A16 16 0 0 0 2 17C2 27 18 45 18 45Z" fill="#ef4444" stroke="#fff" stroke-width="2.5"/><circle cx="18" cy="17" r="6" fill="#fff"/></svg>';
      put(el, destination, "bottom");
    }
    for (const i of incidents) {
      const el = dot(`${PIN} ${i.severity >= 3 ? "bg-danger text-night" : "bg-amber text-night"} cursor-pointer`, "!");
      const body = document.createElement("div");
      body.className = "text-sm text-night";
      const title = document.createElement("strong");
      title.textContent = `${INCIDENT_LABELS[i.type]} · ${SEVERITY_LABELS[i.severity] ?? ""}`;
      const info = document.createElement("div");
      info.textContent = [i.description, i.address, `Fonte: ${i.source}`].filter(Boolean).join(" · ");
      body.append(title, info);
      put(el, [i.lng, i.lat]).setPopup(new maplibregl.Popup({ offset: 18, closeButton: false }).setDOMContent(body));
    }
    for (const p of pois) {
      const el = document.createElement("button");
      el.type = "button";
      el.className =
        "max-w-40 truncate rounded-lg border border-white/70 bg-panel px-2.5 py-1 text-sm font-semibold text-ink shadow-lg hover:bg-raised";
      el.textContent = p.name;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        latest.current.onPickPoi(p);
      });
      put(el, [p.lng, p.lat], "bottom");
    }
  }, [origin, destination, stops, incidents, pois, navigating, created, props.planPoints]);

  // Linha tracejada ligando os pontos do planejamento.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !m.getSource("plan-points")) return;
    const pts = props.planPoints ?? [];
    (m.getSource("plan-points") as GeoJSONSource).setData(
      pts.length >= 2 ? line(pts, "plan") : empty,
    );
  }, [props.planPoints, loaded, styleEpoch]);

  // Veículo.
  const freeActive = Boolean(props.freePos);
  useEffect(() => {
    const m = map.current;
    if (!m || (!navigating && !freeActive)) return;
    const pose = props.engine.current?.pose ?? latest.current.freePos;
    const mk = new maplibregl.Marker({ element: vehicleElement(), pitchAlignment: "map", rotationAlignment: "map" })
      .setLngLat(pose ? [pose.lng, pose.lat] : latest.current.origin)
      .addTo(m);
    vehicle.current = mk;
    return () => {
      mk.remove();
      vehicle.current = null;
      m.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    };
  }, [navigating, props.engine, created, freeActive]);

  useEffect(() => {
    if (!hidden) map.current?.resize();
  }, [hidden]);


  const downloadVisibleArea = async () => {
    const m = map.current;
    if (!m || offlineBusy) return;
    if (!navigator.onLine) { setOfflineStatus("Conecte-se à internet para baixar esta área."); return; }
    setOfflineBusy(true);
    setOfflineStatus("Preparando os mapas da área visível…");
    try {
      // Precisa ser o mesmo TileJSON do estilo, senão os blocos salvos nunca são lidos pelo mapa.
      const metadataUrl = (mapStyle.sources.osm as { url: string }).url;
      const metadataResponse = await fetch(metadataUrl);
      if (!metadataResponse.ok) throw new Error("Não foi possível acessar o serviço de mapas.");
      const metadataCacheResponse = metadataResponse.clone();
      const metadata = await metadataResponse.json() as { tiles?: string[] };
      const template = metadata.tiles?.[0];
      if (!template) throw new Error("O provedor não informou os endereços dos mapas.");
      const bounds = m.getBounds();
      const tiles = new Set<string>();
      for (let z = 10; z <= 14; z++) { // o provedor publica tiles até o zoom 14
        const minX = tileX(bounds.getWest(), z);
        const maxX = tileX(bounds.getEast(), z);
        const minY = tileY(bounds.getNorth(), z);
        const maxY = tileY(bounds.getSouth(), z);
        for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
          tiles.add(template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
        }
      }
      if (tiles.size > 3000) throw new Error("A área é grande demais. Aproxime o zoom e tente novamente (limite de 3.000 blocos).");
      const cache = await caches.open("nexus-map-tiles-v1");
      const queue = [...tiles];
      let completed = 0;
      let bytes = 0;
      const workers = Array.from({ length: 4 }, async () => {
        while (queue.length) {
          const url = queue.shift();
          if (!url) return;
          if (await cache.match(url)) { completed++; continue; }
          const response = await fetch(url);
          if (!response.ok) throw new Error(`Falha ao baixar um bloco do mapa (HTTP ${response.status}).`);
          const copy = response.clone();
          const size = (await response.clone().arrayBuffer()).byteLength;
          bytes += size;
          if (bytes > 50 * 1024 * 1024) throw new Error("O limite de 50 MB por download foi atingido. Aproxime o zoom e tente novamente.");
          await cache.put(url, copy);
          completed++;
          setOfflineStatus(`Salvando mapas: ${completed}/${tiles.size} blocos`);
        }
      });
      await Promise.all(workers);
      await cache.put(metadataUrl, metadataCacheResponse);
      setOfflineStatus(`Área salva para uso offline: ${completed} blocos de mapa.`);
    } catch (error) {
      setOfflineStatus(error instanceof Error ? error.message : "Não foi possível salvar os mapas.");
    } finally {
      setOfflineBusy(false);
    }
  };

  // O MapLibre altera as classes do próprio contêiner, por isso ele fica isolado.
  return (
    <div className={`absolute inset-0 ${hidden ? "hidden" : ""}`} aria-label="Mapa" role="region">
      <div ref={box} className="size-full" data-map-source={created ? (usingLocal ? "local" : "online") : "loading"} />
      <div className="absolute bottom-10 left-3 z-10 flex max-w-[min(70%,22rem)] flex-col-reverse items-start gap-1">
        {usingLocal ? (
          <p className="rounded-lg bg-panel/95 px-2 py-1 text-xs font-semibold text-ink shadow">Mapa do aparelho · rotas exigem internet</p>
        ) : <button type="button" className="rounded-xl border border-white/70 bg-panel px-3 py-2 text-xs font-bold text-ink shadow-lg disabled:opacity-60" onClick={() => void downloadVisibleArea()} disabled={!loaded || offlineBusy}>
          {offlineBusy ? "Salvando mapa…" : "Baixar área para offline"}
        </button>}
        {offlineStatus && <p role="status" className="rounded-lg bg-panel/95 px-2 py-1 text-xs text-ink shadow">{offlineStatus}</p>}
      </div>
    </div>
  );
}

// Memo: o HUD atualiza várias vezes por segundo; o mapa não precisa re-renderizar junto.
export default memo(MapCanvas);
