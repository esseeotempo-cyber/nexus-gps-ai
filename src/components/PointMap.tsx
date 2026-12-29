"use client";

import maplibregl, { type Map as MapLibre, type Marker } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { localMapStyle, mapStyle } from "@/lib/client/mapStyle";
import { chooseLocalMap, loadLocalMap, type LocalMap } from "@/lib/client/offlineMapTiles";
import type { LngLat } from "@/lib/types";

/** Mapa pequeno para escolher ou exibir um ponto. */
export default function PointMap({ point, target, onPick, className = "h-64" }: { point: LngLat; target?: LngLat; onPick?: (p: LngLat) => void; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const pin = useRef<Marker | null>(null);
  const pick = useRef(onPick);
  const initial = useRef({ point, target });
  useEffect(() => {
    pick.current = onPick;
  });
  useEffect(() => {
    const container = box.current;
    if (!container) return;
    let disposed = false;
    const start = (local: LocalMap | null) => {
    const { point: p, target: t } = initial.current;
    const active = chooseLocalMap(local, p);
    const style = active ? localMapStyle(active.url, window.location.origin) : mapStyle;
    const m = new maplibregl.Map({ container, style, center: p, zoom: 15, attributionControl: { compact: true }, cooperativeGestures: true });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const mk = new maplibregl.Marker({ color: t ? "#2fdcf2" : "#ef4444", draggable: Boolean(pick.current) }).setLngLat(p).addTo(m);
    mk.on("dragend", () => {
      const c = mk.getLngLat();
      pick.current?.([c.lng, c.lat]);
    });
    if (t) {
      new maplibregl.Marker({ color: "#ef4444" }).setLngLat(t).addTo(m);
      m.fitBounds(new maplibregl.LngLatBounds(p, p).extend(t), { padding: 60, maxZoom: 15, duration: 0 });
    }
    m.on("click", (e) => pick.current?.([e.lngLat.lng, e.lngLat.lat]));
    map.current = m;
    pin.current = mk;
    };
    void loadLocalMap().then((local) => {
      if (!disposed) start(local);
    });
    return () => {
      disposed = true;
      map.current?.remove();
      map.current = null;
      pin.current = null;
    };
  }, []);
  const [lng, lat] = point;
  useEffect(() => {
    pin.current?.setLngLat([lng, lat]);
    const m = map.current;
    if (m && !m.getBounds().contains([lng, lat])) m.easeTo({ center: [lng, lat] });
  }, [lng, lat]);
  return (
    <div className={`w-full overflow-hidden rounded-xl ${className}`}>
      <div ref={box} className="size-full" />
    </div>
  );
}
