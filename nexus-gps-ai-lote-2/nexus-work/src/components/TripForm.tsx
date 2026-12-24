"use client";

import { useState } from "react";
import FormFooter, { useRecord } from "./FormFooter";
import LocationField, { type Spot } from "./LocationField";

type Trip = {
  id: string;
  title: string;
  originName: string;
  originLat: number;
  originLng: number;
  destName: string;
  destLat: number;
  destLng: number;
  departAt: string | null;
  avoidTolls: boolean;
  avoidHighways: boolean;
  notes: string;
};

const localInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export default function TripForm({ trip }: { trip?: Trip }) {
  const [title, setTitle] = useState(trip?.title ?? "");
  const [from, setFrom] = useState<Spot | null>(trip ? { name: trip.originName, lat: trip.originLat, lng: trip.originLng } : null);
  const [to, setTo] = useState<Spot | null>(trip ? { name: trip.destName, lat: trip.destLat, lng: trip.destLng } : null);
  const [when, setWhen] = useState<string | null>(null);
  const [avoidTolls, setTolls] = useState(trip?.avoidTolls ?? false);
  const [avoidHighways, setHighways] = useState(trip?.avoidHighways ?? false);
  const [notes, setNotes] = useState(trip?.notes ?? "");
  const rec = useRecord("/api/trips", trip?.id, "/viagens");
  const shown = when ?? localInput(trip?.departAt ?? null);
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!from || !to) return rec.setError("Escolha a origem e o destino na busca.");
        void rec.save({
          title,
          originName: from.name,
          originLat: from.lat,
          originLng: from.lng,
          destName: to.name,
          destLat: to.lat,
          destLng: to.lng,
          departAt: shown ? new Date(shown).toISOString() : null,
          avoidTolls,
          avoidHighways,
          notes,
        });
      }}
    >
      <div>
        <label htmlFor="title" className="label">
          Título
        </label>
        <input id="title" required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Feriado em Criciúma" className="field" />
      </div>
      <LocationField label="Origem" value={from} onChange={setFrom} showMap={false} />
      <LocationField label="Destino" value={to} onChange={setTo} />
      <div>
        <label htmlFor="when" className="label">
          Saída (opcional)
        </label>
        <input id="when" type="datetime-local" suppressHydrationWarning value={shown} onChange={(e) => setWhen(e.target.value)} className="field sm:max-w-xs" />
      </div>
      <fieldset className="space-y-1">
        <legend className="label">Preferências</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={avoidTolls} onChange={(e) => setTolls(e.target.checked)} className="size-5 accent-route" />
          Evitar pedágios
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={avoidHighways} onChange={(e) => setHighways(e.target.checked)} className="size-5 accent-route" />
          Evitar rodovias
        </label>
      </fieldset>
      <div>
        <label htmlFor="notes" className="label">
          Observações (opcional)
        </label>
        <textarea id="notes" rows={3} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Parar para almoçar em Laguna" className="field py-2.5" />
      </div>
      <FormFooter busy={rec.busy} error={rec.error} back="/viagens" saveLabel={trip ? "Salvar alterações" : "Salvar viagem"} onDelete={trip && rec.remove} what="esta viagem" />
    </form>
  );
}
