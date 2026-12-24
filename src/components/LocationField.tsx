"use client";

import { Crosshair } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { api } from "@/lib/client/api";
import type { LngLat, PlaceHit } from "@/lib/types";
import PlaceSearch from "./PlaceSearch";

const PointMap = dynamic(() => import("./PointMap"), { ssr: false });

export type Spot = { name: string; lat: number; lng: number };

/** Local por busca, GPS ou toque no mapa. */
export default function LocationField({ label, value, onChange, showMap = true }: { label: string; value: Spot | null; onChange: (s: Spot) => void; showMap?: boolean }) {
  const [message, setMessage] = useState("");

  const named = async (p: LngLat) => {
    onChange({ name: `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`, lat: p[1], lng: p[0] });
    const hit = await api<PlaceHit | null>(`/api/reverse?lat=${p[1]}&lng=${p[0]}`).catch(() => null);
    if (hit) onChange({ name: [hit.name, hit.detail].filter(Boolean).join(", ").slice(0, 240), lat: p[1], lng: p[0] });
  };

  const locate = () => {
    setMessage("");
    if (!("geolocation" in navigator)) return setMessage("Este dispositivo não oferece localização.");
    navigator.geolocation.getCurrentPosition(
      (p) => void named([p.coords.longitude, p.coords.latitude]),
      () => setMessage("Não consegui obter sua localização. Busque pelo endereço."),
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  return (
    <div>
      <span className="label">{label}</span>
      <PlaceSearch
        label={label}
        value={value?.name ?? ""}
        placeholder="Busque um endereço, cidade ou estabelecimento"
        near={value ? [value.lng, value.lat] : [-48.5482, -27.5949]}
        onSelect={(h) => onChange({ name: [h.name, h.detail].filter(Boolean).join(", ").slice(0, 240), lat: h.lat, lng: h.lng })}
        extra={
          <button type="button" onClick={locate} aria-label="Usar minha localização" title="Usar minha localização" className="grid size-11 shrink-0 place-items-center text-route hover:text-white">
            <Crosshair className="size-5" aria-hidden />
          </button>
        }
      />
      {message && <p className="mt-1.5 text-sm text-danger">{message}</p>}
      {showMap && value && (
        <div className="mt-2">
          <PointMap point={[value.lng, value.lat]} onPick={named} />
          <p className="mt-1.5 text-sm text-muted">Toque no mapa ou arraste o marcador para ajustar.</p>
        </div>
      )}
    </div>
  );
}
