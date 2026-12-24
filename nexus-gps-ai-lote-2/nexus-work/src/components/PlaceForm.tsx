"use client";

import { useState } from "react";
import { PLACE_CATEGORIES } from "@/lib/format";
import FormFooter, { useRecord } from "./FormFooter";
import LocationField, { type Spot } from "./LocationField";

type Place = { id: string; name: string; category: string; address: string; notes: string; lat: number; lng: number };

export default function PlaceForm({ place }: { place?: Place }) {
  const [name, setName] = useState(place?.name ?? "");
  const [category, setCategory] = useState(place?.category ?? "favorito");
  const [notes, setNotes] = useState(place?.notes ?? "");
  const [spot, setSpot] = useState<Spot | null>(place ? { name: place.address, lat: place.lat, lng: place.lng } : null);
  const rec = useRecord("/api/places", place?.id, "/lugares");
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!spot) return rec.setError("Escolha o local na busca ou no mapa.");
        void rec.save({ name, category, notes, address: spot.name, lat: spot.lat, lng: spot.lng });
      }}
    >
      <div>
        <label htmlFor="name" className="label">
          Nome
        </label>
        <input id="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Casa da mãe" className="field" />
      </div>
      <LocationField label="Endereço" value={spot} onChange={setSpot} />
      <div>
        <label htmlFor="category" className="label">
          Categoria
        </label>
        <select id="category" value={category} onChange={(e) => setCategory(e.target.value)} className="field">
          {Object.entries(PLACE_CATEGORIES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-sm text-muted">Com Casa e Trabalho, o copiloto entende &ldquo;me leva para casa&rdquo;.</p>
      </div>
      <div>
        <label htmlFor="notes" className="label">
          Observações (opcional)
        </label>
        <textarea id="notes" rows={3} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Entrada pela rua de trás" className="field py-2.5" />
      </div>
      <FormFooter busy={rec.busy} error={rec.error} back="/lugares" saveLabel={place ? "Salvar alterações" : "Salvar lugar"} onDelete={place && rec.remove} what="este lugar" />
    </form>
  );
}
