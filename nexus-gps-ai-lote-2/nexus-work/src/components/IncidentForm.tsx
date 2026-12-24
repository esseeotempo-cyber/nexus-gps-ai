"use client";

import { useState } from "react";
import { INCIDENT_LABELS, SEVERITY_LABELS } from "@/lib/format";
import type { IncidentType } from "@/lib/types";
import FormFooter, { useRecord } from "./FormFooter";
import LocationField, { type Spot } from "./LocationField";

type Row = { id: string; type: string; severity: number; description: string; address: string; lat: number; lng: number };

export default function IncidentForm({ incident }: { incident?: Row }) {
  const [type, setType] = useState<IncidentType>((incident?.type as IncidentType) ?? "acidente");
  const [severity, setSeverity] = useState(incident?.severity ?? 2);
  const [hours, setHours] = useState(2);
  const [description, setDescription] = useState(incident?.description ?? "");
  const [spot, setSpot] = useState<Spot | null>(incident ? { name: incident.address, lat: incident.lat, lng: incident.lng } : null);
  const rec = useRecord("/api/incidents", incident?.id, "/alertas");
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!spot) return rec.setError("Marque onde está a ocorrência.");
        void rec.save({ type, severity, hours, description, address: spot.name, lat: spot.lat, lng: spot.lng });
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="type" className="label">
            O que aconteceu
          </label>
          <select id="type" value={type} onChange={(e) => setType(e.target.value as IncidentType)} className="field">
            {Object.entries(INCIDENT_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="severity" className="label">
            Gravidade
          </label>
          <select id="severity" value={severity} onChange={(e) => setSeverity(Number(e.target.value))} className="field">
            {Object.entries(SEVERITY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>
      <LocationField label="Onde" value={spot} onChange={setSpot} />
      <p className="text-sm text-muted">Para afetar uma rota, o marcador precisa estar a até 70 m da via.</p>
      <div>
        <label htmlFor="description" className="label">
          Detalhes (opcional)
        </label>
        <textarea id="description" rows={2} maxLength={280} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Faixa da direita bloqueada" className="field py-2.5" />
      </div>
      <div>
        <label htmlFor="hours" className="label">
          {incident ? "Manter ativo a partir de agora por" : "Expira em"}
        </label>
        <select id="hours" value={hours} onChange={(e) => setHours(Number(e.target.value))} className="field sm:max-w-xs">
          <option value={1}>1 hora</option>
          <option value={2}>2 horas</option>
          <option value={6}>6 horas</option>
          <option value={24}>1 dia</option>
          <option value={168}>7 dias</option>
        </select>
      </div>
      <FormFooter busy={rec.busy} error={rec.error} back="/alertas" saveLabel={incident ? "Salvar alterações" : "Publicar alerta"} onDelete={incident && rec.remove} what="este alerta" />
    </form>
  );
}
