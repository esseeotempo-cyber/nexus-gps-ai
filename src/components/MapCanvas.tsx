"use client";

import maplibregl, { type GeoJSONSource, type Map as MapLibre, type Marker } from "maplibre-gl";
import { useEffect, useRef, useState, type RefObject } from "react";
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
  el.className = "grid size-[76px] place-items-center pointer-events-none";
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", "Posição e direção do veículo");
  // SVG inline: não depende de /vehicle-marker.svg nem de um arquivo raster embutido.
  // A frente do carro aponta para o norte (topo); MapLibre aplica o heading do GPS.
  el.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="76" height="76" viewBox="0 0 128 128" aria-hidden="true" style="display:block;width:76px;height:76px;overflow:visible;filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))">
    <circle cx="64" cy="64" r="57" fill="#102a43" fill-opacity=".22" stroke="#ffffff" stroke-opacity=".85" stroke-width="3"/>
    <path d="M64 5 48 29h32L64 5Z" fill="#22d3ee" stroke="#083344" stroke-width="2" stroke-linejoin="round"/>
    <path d="M43 31 35 45 29 91q0 8 8 11l8 4h38l8-4q8-3 8-11l-6-46-8-14Z" fill="#e5edf5" stroke="#102a43" stroke-width="5" stroke-linejoin="round"/>
    <path d="m45 38-7 15-4 35q0 6 6 8l5 2h38l5-2q6-2 6-8l-4-35-7-15Z" fill="#263d50"/>
    <path d="m47 43 5-8h24l5 8 5 13H42Z" fill="#7dd3fc" stroke="#dff7ff" stroke-width="2"/>
    <path d="m42 61 44 0 5 25q0 5-5 7H42q-5-2-5-7Z" fill="#8ca6b8" stroke="#dbeafe" stroke-width="2"/>
    <path d="M43 100h42l-5 8H48Z" fill="#0f172a"/>
    <path d="M35 53h8v13h-9Zm59 0h-8v13h9Z" fill="#fef3c7" stroke="#92400e" stroke-width="1.5"/>
    <path d="M39 89h9v8h-9Zm50 0h-9v8h9Z" fill="#ef4444" stroke="#7f1d1d" stroke-width="1.5"/>
    <path d="M64 17v10" stroke="#083344" stroke-width="3" stroke-linecap="round"/>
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
  add("alts-line", "alts", "#8a99a8", 4);
  add("done-line", "done", "#aab6c0", 6);
  add("main-case", "main", "#ffffff", 12);
  add("main-line", "main", "#1769aa", 7);
  // Camada exclusiva da navegação ativa: não altera a rota de pré-visualização nem o mapa-base.
  add("nav-active-case", "nav-active", "#102a43", 14, 0.98);
  add("nav-active-line", "nav-active", "#00a6ff", 8, 0.98);
}

function tileX(lng: number, zoom: number) {
  return Math.floor(((lng + 180) / 360) * 2 ** zoom);
}
function tileY(lat: number, zoom: number) {
  const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * 2 ** zoom);
}

export default function MapCanvas(props: Props) {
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
    // Só recria o estilo quando a fonte cartográfica realmente muda.
    // Atualizações do OPFS podem ocorrer sem alterar o pacote ativo; forçar
    // setStyle nesses eventos fazia as ruas piscarem durante a navegação.
    const applyMapSource = () => {
      const center = m.getCenter();
      const next = chooseLocalMap(local, [center.lng, center.lat]);
      if (next?.url === active?.url) return;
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
        applyMapSource();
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
    m.on("click", "alts-line", (e) => {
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

    const sizes = new ResizeObserver(() => m.resize());
    sizes.observe(container);

    let frame = 0;
    let lastTrim = 0;
    let last = performance.now();
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(0.5, (now - last) / 1000);
      last = now;
      const { engine, navigating, follow, hidden, view } = latest.current;
      const e = engine.current;
      if (!navigating || !e || hidden || !ready.current) return;
      const { lng, lat, heading, speed, at } = e.pose;
      vehicle.current?.setLngLat([lng, lat]).setRotation(heading);
      if (follow) {
        const zoom = (view === "aerial" ? 18 : 17.2) - Math.min(1.25, speed / 24);
        const h = m.getContainer().clientHeight;
        m.jumpTo({
          center: [lng, lat],
          bearing: heading,
          pitch: view === "aerial" ? 58 : 0,
          // Longe do alvo (acabou de iniciar), vai direto; depois ajusta com suavidade.
          zoom: Math.abs(zoom - m.getZoom()) > 2 ? zoom : m.getZoom() + (zoom - m.getZoom()) * (1 - Math.exp(-dt * 2)),
          padding: { top: h * (view === "aerial" ? 0.42 : 0.34), bottom: 0, left: 0, right: 0 },
        });
      }
      if (now - lastTrim > 700) {
        lastTrim = now;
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
    // A renderização online não pode depender da leitura do OPFS: em alguns WebViews
    // a enumeração do armazenamento local demora ou fica pendente. Inicia online
    // imediatamente após um limite curto e aplica o pacote offline quando estiver pronto.
    let started = false;
    const boot = (local: LocalMap | null) => {
      if (disposed || started) return;
      started = true;
      clearTimeout(bootTimer);
      start(local);
    };
    const bootTimer = setTimeout(() => boot(null), 1200);
    void loadLocalMap().then((local) => {
      if (disposed) return;
      if (!started) boot(local);
      else if (local) window.dispatchEvent(new Event(MAP_UPDATED_EVENT));
    }).catch(() => boot(null));
    return () => {
      disposed = true;
      clearTimeout(bootTimer);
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
    const controller = new AbortController();
    const coords = active.coords.length > 12000
      ? active.coords.filter((_, index) => index % Math.ceil(active.coords.length / 12000) === 0)
      : active.coords;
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
        setSpeedCameras([]);
        latest.current.onSpeedCameras([]);
      });
    return () => controller.abort();
  }, [routes, activeId]);

  // Overlay independente de radares: não altera rotas, tiles nem marcadores existentes.
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    speedCameraMarkers.current.forEach((marker) => marker.remove());
    speedCameraMarkers.current = [];
    for (const camera of speedCameras) {
      const el = document.createElement("div");
      el.className = "grid size-7 place-items-center rounded-full border-2 border-white bg-violet-700 text-sm font-black text-white shadow-lg";
      el.textContent = "R";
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
    if (!navigating) put(dot("size-5 rounded-full border-4 border-white bg-route shadow-lg"), origin);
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
  }, [origin, destination, stops, incidents, pois, navigating, created]);

  // Veículo.
  useEffect(() => {
    const m = map.current;
    if (!m || !navigating) return;
    const pose = props.engine.current?.pose;
    const mk = new maplibregl.Marker({ element: vehicleElement(), pitchAlignment: "map", rotationAlignment: "map" })
      .setLngLat(pose ? [pose.lng, pose.lat] : latest.current.origin)
      .addTo(m);
    vehicle.current = mk;
    return () => {
      mk.remove();
      vehicle.current = null;
      m.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    };
  }, [navigating, props.engine, created]);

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
