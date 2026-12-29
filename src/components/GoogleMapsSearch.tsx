"use client";

import { useState } from "react";
import type { FormEvent } from "react";

type Place = {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  category: string | null;
  mapsUrl: string | null;
};

export default function GoogleMapsSearch() {
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (query.trim().length < 2) return;
    setLoading(true);
    setError("");
    setPlaces([]);
    try {
      const response = await fetch("/api/google-maps/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-nexus-app": "1" },
        body: JSON.stringify({ query: query.trim() }),
      });
      const data = await response.json() as { places?: Place[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Falha na pesquisa.");
      setPlaces(data.places ?? []);
      if (!(data.places?.length)) setError("Nenhum local encontrado. Tente informar o tipo de estabelecimento e a cidade.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível realizar a pesquisa.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <form onSubmit={search} className="flex flex-col gap-3 sm:flex-row">
        <label className="sr-only" htmlFor="osm-place-query">O que deseja encontrar?</label>
        <input
          id="osm-place-query"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Ex.: postos de combustível em Criciúma"
          maxLength={180}
          className="min-h-12 min-w-0 flex-1 rounded-xl border border-edge bg-panel px-4 text-base text-ink outline-none focus:border-route"
        />
        <button className="btn-primary min-h-12" type="submit" disabled={loading || query.trim().length < 2}>
          {loading ? "Pesquisando..." : "Pesquisar"}
        </button>
      </form>

      {error && <p role="status" className="mt-5 rounded-xl border border-edge bg-panel p-4 text-sm">{error}</p>}

      {places.length > 0 && (
        <div className="mt-6 space-y-3">
          <p className="text-sm text-muted">{places.length} resultado(s) encontrados via OpenStreetMap</p>
          {places.map((place) => (
            <article key={place.id || place.name} className="rounded-2xl border border-edge bg-panel p-4">
              <h2 className="text-lg font-bold">{place.name}</h2>
              {place.category && <p className="mt-1 text-xs uppercase tracking-wide text-muted">{place.category}</p>}
              {place.address && <p className="mt-2 text-sm text-muted">{place.address}</p>}
              <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
                {place.mapsUrl && <a className="text-route underline" href={place.mapsUrl} target="_blank" rel="noreferrer">Ver no OpenStreetMap</a>}
                {place.latitude !== null && place.longitude !== null && <a className="text-route underline" href={`/?to=${place.latitude},${place.longitude}&name=${encodeURIComponent(place.name)}`}>Traçar rota no NEXUS</a>}
              </div>
            </article>
          ))}
        </div>
      )}
      <p className="mt-6 text-xs leading-relaxed text-muted">
        Dados colaborativos do OpenStreetMap. Telefone, avaliações e horários podem não estar disponíveis.
        © OpenStreetMap contributors — dados sob licença ODbL.
      </p>
    </section>
  );
}
