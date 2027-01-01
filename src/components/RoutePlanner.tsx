"use client";

import { ArrowDown, ArrowUp, ChevronDown, Crosshair, ExternalLink, Flag, Loader2, Play, X } from "lucide-react";
import Link from "next/link";
import { useId, useState, useSyncExternalStore, type ReactNode, useEffect } from "react";
import { fmtDistance, fmtDuration, PLACE_CATEGORIES, POI_LABELS } from "@/lib/format";
import { PROFILES, type Profile, type Settings } from "@/lib/settings";
import type { LngLat, PlaceHit, Poi, PoiCategory, RoutesResponse } from "@/lib/types";
import type { TrailStats, TrailWaypoint, TrackSummary, LoggerProfileName } from "@/lib/trailmate";
import PlaceSearch from "./PlaceSearch";
import { getOdometerKm, setOdometerKm } from "@/lib/client/odometer";
import type { SavedRouteEntry } from "@/lib/client/savedRoute";
import { VOICE_PHRASES, deleteRecording, loadRecordings, saveRecording } from "@/lib/client/userVoice";

export type SavedPlace = { id: string; name: string; category: string; address: string; lat: number; lng: number };

const STARTERS: PlaceHit[] = [
  { id: "s1", name: "Lagoa da Conceição", detail: "Serra curta, com curvas fechadas", lat: -27.6037, lng: -48.4569 },
  { id: "s2", name: "Criciúma", detail: "Estrada longa pela BR-101, com pedágio", lat: -28.6775, lng: -49.3697 },
  { id: "s3", name: "Centro Histórico de São José", detail: "Pontes e viadutos até o continente", lat: -27.6146, lng: -48.6275 },
];

export default function RoutePlanner({
  origin,
  originIsGps,
  destination,
  stops,
  settings,
  signedIn,
  saved,
  result,
  activeId,
  loading,
  locating,
  error,
  pois,
  poiCategory,
  poiLoading,
  onOrigin,
  onLocate,
  onDestination,
  onClear,
  onRemoveStop,
  onMoveStop,
  onSettings,
  voiceOptions,
  onPick,
  onStart,
  onRetry,
  onPois,
  onAddPoi,
  onCitiesRoute,
  savedRoutes,
  onResumeSaved,
  onDeleteSaved,
  navigating,
  trailRecording,
  trailProfile,
  onTrailProfile,
  trailStats,
  trailItems,
  waypoints,
  compassHeading,
  onToggleRecording,
  onSaveWaypoint,
  onAddWaypoint,
  onDeleteWaypoint,
  onImportGpx,
  onExportGpx,
  onEnableCompass,
}: {
  origin: PlaceHit;
  originIsGps: boolean;
  destination: PlaceHit | null;
  stops: PlaceHit[];
  settings: Settings;
  signedIn: boolean;
  saved: SavedPlace[];
  result: RoutesResponse | null;
  activeId: string | null;
  loading: boolean;
  locating: boolean;
  error: string;
  pois: Poi[];
  poiCategory: PoiCategory | null;
  poiLoading: boolean;
  onOrigin: (p: PlaceHit) => void;
  onLocate: () => void;
  onDestination: (p: PlaceHit) => void;
  onClear: () => void;
  onRemoveStop: (id: string) => void;
  onMoveStop: (id: string, direction: -1 | 1) => void;
  onSettings: (s: Partial<Settings>) => void;
  voiceOptions: { name: string; lang: string }[];
  onPick: (id: string) => void;
  onStart: (mode: "gps" | "simulation") => void;
  onRetry: () => void;
  onPois: (c: PoiCategory | null) => void;
  onAddPoi: (p: Poi) => void;
  onCitiesRoute: (names: string[], save: boolean) => void;
  savedRoutes: SavedRouteEntry[];
  onResumeSaved: (entry: SavedRouteEntry) => void;
  onDeleteSaved: (id: string) => void;
  navigating: boolean;
  trailRecording: boolean;
  trailProfile: LoggerProfileName;
  onTrailProfile: (profile: LoggerProfileName) => void;
  trailStats: TrailStats | null;
  trailItems: TrackSummary[];
  waypoints: TrailWaypoint[];
  compassHeading: number | null;
  onToggleRecording: () => void;
  onSaveWaypoint: () => void;
  onAddWaypoint: (waypoint: TrailWaypoint) => void;
  onDeleteWaypoint: (id: string) => void;
  onImportGpx: (file: File) => void;
  onExportGpx: () => void;
  onEnableCompass: () => void;
}) {
  const profileId = useId();
  const near: LngLat = [origin.lng, origin.lat];
  const active = result?.routes.find((r) => r.id === activeId) ?? null;
  const gmaps = destination
    ? `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}&travelmode=driving${stops.length ? `&waypoints=${encodeURIComponent(stops.map((s) => `${s.lat},${s.lng}`).join("|"))}` : ""}`
    : "";
  const waze = destination ? `https://waze.com/ul?ll=${destination.lat},${destination.lng}&navigate=yes` : "";

  return (
    <div className="flex flex-col">
      <div className="space-y-2 p-4 pb-3">
        <PlaceSearch
          label="Origem"
          value={origin.name}
          placeholder="De onde você sai?"
          near={near}
          onSelect={onOrigin}
          icon={<span className={`mx-1 size-3 shrink-0 rounded-full border-[3px] ${originIsGps ? "border-route" : "border-muted"}`} />}
          extra={
            <button type="button" onClick={onLocate} disabled={locating} aria-label="Usar minha localização" title="Usar minha localização" className="grid size-11 shrink-0 place-items-center text-route hover:text-white">
              {locating ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Crosshair className="size-5" aria-hidden />}
            </button>
          }
        />
        {stops.map((s, i) => (
          <div key={s.id} className="flex min-h-11 items-center gap-2.5 rounded-xl bg-raised pl-3">
            <span className="num w-5 text-center font-bold text-route">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{s.name}</span>
            <div className="flex shrink-0 items-center">
              <button type="button" onClick={() => onMoveStop(s.id, -1)} disabled={i === 0} aria-label={`Mover ${s.name} para cima`} title="Antecipar parada" className="grid size-10 place-items-center text-muted hover:text-ink disabled:opacity-25">
                <ArrowUp className="size-4" aria-hidden />
              </button>
              <button type="button" onClick={() => onMoveStop(s.id, 1)} disabled={i === stops.length - 1} aria-label={`Mover ${s.name} para baixo`} title="Adiar parada" className="grid size-10 place-items-center text-muted hover:text-ink disabled:opacity-25">
                <ArrowDown className="size-4" aria-hidden />
              </button>
              <button type="button" onClick={() => onRemoveStop(s.id)} aria-label={`Remover parada ${s.name}`} title="Remover parada" className="grid size-10 place-items-center text-muted hover:text-ink">
                <X className="size-5" aria-hidden />
              </button>
            </div>
          </div>
        ))}
        <PlaceSearch
          label="Destino"
          value={destination?.name ?? ""}
          placeholder="Para onde vamos?"
          near={near}
          onSelect={onDestination}
          onClear={onClear}
          icon={<Flag className="size-5 shrink-0 text-danger" aria-hidden />}
        />
      </div>

      <div className="px-4 pb-8">

      <section aria-label="Trail Mate" className="mb-4 space-y-3 rounded-xl border border-edge bg-raised p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold">Trail Mate</h2>
          <span className={`text-xs font-semibold ${trailRecording ? "text-danger" : "text-muted"}`}>
            {trailRecording ? "Gravando" : navigating ? "Navegação ativa" : "Pronto"}
          </span>
        </div>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="font-semibold">Perfil de gravação</span>
          <select aria-label="Perfil de gravação da trilha" value={trailProfile} disabled={trailRecording} onChange={(event) => onTrailProfile(event.target.value as LoggerProfileName)} className="min-h-9 rounded-lg border border-edge bg-panel px-2 disabled:opacity-50">
            <option value="walk">Caminhada</option>
            <option value="bike">Bicicleta</option>
            <option value="car">Carro</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onToggleRecording} disabled={!navigating && !trailRecording} className="btn-primary min-h-10 px-3 text-sm disabled:opacity-40">
            {trailRecording ? "Parar e salvar" : "Gravar trilha"}
          </button>
          <button type="button" onClick={onExportGpx} className="btn-quiet min-h-10 px-3 text-sm">
            Exportar GPX
          </button>
          <button type="button" onClick={onSaveWaypoint} className="btn-quiet min-h-10 px-3 text-sm">
            Salvar waypoint
          </button>
          <label className="flex min-h-10 cursor-pointer items-center justify-center rounded-xl border border-edge bg-panel px-3 text-center text-sm font-semibold">
            Importar GPX
            <input
              type="file"
              accept=".gpx,application/gpx+xml,application/xml,text/xml"
              className="sr-only"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) onImportGpx(file);
                event.currentTarget.value = "";
              }}
            />
          </label>
          <button type="button" onClick={onEnableCompass} className="btn-quiet col-span-2 min-h-10 px-3 text-sm">
            {compassHeading === null ? "Ativar bússola" : `Bússola: ${Math.round(compassHeading)}°`}
          </button>
        </div>
        {trailStats && (
          <div className="grid grid-cols-2 gap-2 text-sm" aria-label="Estatísticas da trilha">
            <p><span className="text-muted">Distância:</span> <strong>{fmtDistance(trailStats.distanceM)}</strong></p>
            <p><span className="text-muted">Subida:</span> <strong>{Math.round(trailStats.elevationGainM)} m</strong></p>
            <p><span className="text-muted">Descida:</span> <strong>{Math.round(trailStats.elevationLossM)} m</strong></p>
            <p><span className="text-muted">Velocidade média:</span> <strong>{trailStats.averageSpeedKmh.toFixed(1)} km/h</strong></p>
          </div>
        )}
        {trailItems.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Trilhas salvas neste aparelho</h3>
            <ul className="space-y-1 text-sm">
              {trailItems.slice(0, 3).map((track) => (
                <li key={track.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">{track.name}</span>
                  <span className="shrink-0 text-xs text-muted">{track.pointCount} pontos</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {waypoints.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Waypoints ({waypoints.length})</h3>
            <ul className="max-h-36 space-y-1 overflow-y-auto text-sm">
              {waypoints.map((waypoint) => (
                <li key={waypoint.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{waypoint.name}</span>
                  <button type="button" onClick={() => onAddWaypoint(waypoint)} disabled={stops.length >= 6} className="text-xs font-semibold text-route disabled:opacity-40">Adicionar à rota</button>
                  <button type="button" onClick={() => onDeleteWaypoint(waypoint.id)} aria-label={`Excluir ${waypoint.name}`} className="px-1 text-muted">×</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-muted">As trilhas e waypoints ficam armazenados localmente neste aparelho. A bússola depende do suporte do navegador e do sensor do dispositivo.</p>
      </section>
        {!destination && (
          <div className="space-y-6 pt-1">
            {saved.length > 0 && (
              <section>
                <h2 className="mb-2 text-base font-bold">Seus lugares</h2>
                <ul className="divide-y divide-edge/60">
                  {saved.slice(0, 5).map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => onDestination({ id: p.id, name: p.name, detail: p.address, lat: p.lat, lng: p.lng })} className="flex min-h-13 w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-raised">
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{p.name}</span>
                          {p.address && <span className="block truncate text-sm text-muted">{p.address}</span>}
                        </span>
                        <span className="shrink-0 text-sm text-muted">{PLACE_CATEGORIES[p.category]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <CitiesRoute onCitiesRoute={onCitiesRoute} />
            {savedRoutes.length > 0 && (
              <section aria-label="Rotas salvas">
                <h2 className="mb-1 text-base font-bold">Rotas salvas — navegar sem internet</h2>
                <p className="mb-2 text-sm text-muted">Rotas dos pontos que você salvou no celular, com o mapa do caminho.</p>
                <ul className="space-y-1.5">
                  {savedRoutes.map((entry) => (
                    <li key={entry.id} className="flex items-center gap-2 rounded-2xl border border-edge px-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{entry.name}</span>
                        <span className="block text-xs text-muted">{entry.stops.length ? `${entry.stops.length + 2} pontos · ` : ""}salva em {new Date(entry.savedAt).toLocaleDateString("pt-BR")}</span>
                      </span>
                      <button type="button" onClick={() => onResumeSaved(entry)} className="btn-quiet min-h-9 shrink-0 px-3 text-sm font-bold">Navegar</button>
                      <button type="button" aria-label={`Apagar rota ${entry.name}`} onClick={() => onDeleteSaved(entry.id)} className="shrink-0 px-1 text-muted">×</button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <CalibrationSettings settings={settings} onSettings={onSettings} />
            <VoicePicker settings={settings} voiceOptions={voiceOptions} onSettings={onSettings} />
            <UserVoiceRecorder settings={settings} onSettings={onSettings} />
            <section>
              <h2 className="mb-2 text-base font-bold">Experimente uma rota real</h2>
              <ul className="divide-y divide-edge/60">
                {STARTERS.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => onDestination(p)} className="min-h-13 w-full rounded-lg px-2 py-2 text-left hover:bg-raised">
                      <span className="block font-semibold">{p.name}</span>
                      <span className="block text-sm text-muted">{p.detail}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            {!signedIn && (
              <p className="text-sm text-muted">
                <Link href="/entrar" className="font-semibold text-ink underline">
                  Entre na sua conta
                </Link>{" "}
                para salvar lugares, planejar viagens e registrar alertas.
              </p>
            )}
          </div>
        )}

        {destination && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <label htmlFor={profileId} className="sr-only">
                  Prioridade da rota
                </label>
                <select id={profileId} value={settings.profile} onChange={(e) => onSettings({ profile: e.target.value as Profile })} className="h-10 appearance-none rounded-full border border-edge bg-raised pr-9 pl-4 text-sm font-semibold">
                  {Object.entries(PROFILES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute top-3 right-3 size-4 text-muted" aria-hidden />
              </div>
              <Toggle on={settings.avoidTolls} onClick={() => onSettings({ avoidTolls: !settings.avoidTolls })}>
                Sem pedágio
              </Toggle>
              <Toggle on={settings.avoidHighways} onClick={() => onSettings({ avoidHighways: !settings.avoidHighways })}>
                Sem rodovias
              </Toggle>
              <Toggle on={settings.avoidUnpaved} onClick={() => onSettings({ avoidUnpaved: !settings.avoidUnpaved })}>
                Sem estrada de chão
              </Toggle>
              <label className="flex min-h-10 items-center gap-2 rounded-full border border-edge bg-raised px-3 text-xs font-semibold text-ink">
                Voz TTS
                <select aria-label="Selecionar voz dos alertas" value={settings.voiceName} onChange={(e) => onSettings({ voiceName: e.target.value })} className="max-w-40 bg-transparent text-xs">
                  <option value="">Automática</option>
                  {voiceOptions.map((voice) => <option key={voice.name} value={voice.name}>{voice.name} ({voice.lang})</option>)}
                </select>
                <button type="button" onClick={() => previewVoice(settings.voiceName)} className="font-bold text-route">Ouvir</button>
              </label>
            </div>

            {loading && (
              <p role="status" className="flex items-center gap-2.5 py-4 text-lg">
                <Loader2 className="size-5 animate-spin text-route" aria-hidden /> Comparando caminhos…
              </p>
            )}
            {error && !loading && (
              <div role="alert" className="rounded-xl bg-[#5a2745] p-4">
                <p>{error}</p>
                <button type="button" onClick={onRetry} className="btn-quiet mt-3">
                  Tentar de novo
                </button>
              </div>
            )}

            {!loading && result && active && (
              <>
                <ul className="space-y-2" aria-label="Rotas encontradas">
                  {result.routes.map((r, i) => {
                    const on = r.id === activeId;
                    return (
                      <li key={r.id} className={`rounded-xl border-2 ${on ? "border-route bg-raised" : "border-transparent bg-raised/55 hover:bg-raised"}`}>
                        <button type="button" onClick={() => onPick(r.id)} aria-pressed={on} className="w-full px-4 py-3 text-left">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="num text-2xl font-extrabold">{fmtDuration(r.duration + r.delay)}</span>
                            <span className="num font-semibold">{fmtDistance(r.distance)}</span>
                          </span>
                          <span className="mt-0.5 block text-base text-muted">{r.via ? `Por ${r.via}` : "Vias locais"}</span>
                          <span className="mt-1.5 flex flex-wrap gap-x-3 text-sm font-semibold">
                            {i === 0 && result.routes.length > 1 && <span className="text-[#6ff0b4]">Recomendada</span>}
                            {r.tags.map((t) => (
                              <span key={t}>{t}</span>
                            ))}
                            {r.tollKm ? <span className="text-amber">Pedágio</span> : null}
                            {r.incidents.length > 0 && <span className="text-danger">{r.incidents.length} alerta(s)</span>}
                          </span>
                        </button>
                        {on && (
                          <details className="border-t border-edge px-4">
                            <summary className="flex min-h-11 items-center justify-between text-sm font-semibold">
                              Como comparamos
                              <span className="num text-muted">
                                Nota {r.score} de 100
                              </span>
                            </summary>
                            <dl className="pb-3">
                              {r.factors.map((f) => (
                                <div key={f.label} className="flex justify-between gap-4 py-1 text-sm">
                                  <dt className="text-muted">{f.label}</dt>
                                  <dd className="num text-right">{f.value}</dd>
                                </div>
                              ))}
                              <div className="flex justify-between gap-4 py-1 text-sm">
                                <dt className="text-muted">Calculada por</dt>
                                <dd>{r.provider}, dados OpenStreetMap</dd>
                              </div>
                            </dl>
                          </details>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="sticky bottom-0 z-20 flex gap-2 border-t border-edge bg-panel/95 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
                  <button type="button" onClick={() => onStart("gps")} className="btn-primary min-h-13 flex-1 text-lg">
                    Iniciar
                  </button>
                  <button type="button" onClick={() => onStart("simulation")} className="btn-quiet min-h-13 flex-1">
                    <Play className="size-5" aria-hidden /> Simular
                  </button>
                </div>
                <div aria-label="Fontes fundidas nesta rota" className="flex flex-wrap items-center gap-1.5 text-[13px]">
                  <span className="text-muted">Fontes:</span>
                  <Chip dot="bg-ok">OpenStreetMap</Chip>
                  {[...new Set(result.routes.map((r) => r.provider))].map((p) => (
                    <Chip key={p} dot="bg-ok">
                      Rota {p}
                    </Chip>
                  ))}
                  {result.traffic.live
                    ? result.traffic.sources.map((t) => (
                        <Chip key={t} dot="bg-ok">
                          {t} ao vivo
                        </Chip>
                      ))
                    : [
                        <Chip key="off" dot="bg-muted">
                          {result.traffic.configured === false ? "trânsito ao vivo não configurado" : "trânsito ao vivo indisponível"}
                        </Chip>,
                      ]}
                  <Chip dot={result.traffic.failed.includes("Comunidade NEXUS") ? "bg-danger" : "bg-ok"}>Comunidade NEXUS</Chip>
                  {result.traffic.failed.filter((t) => t !== "Comunidade NEXUS").map((t) => (
                    <Chip key={t} dot="bg-danger">
                      {t} sem resposta
                    </Chip>
                  ))}
                </div>
                {result.warnings.map((w) => (
                  <p key={w} className="text-sm text-amber">
                    {w}
                  </p>
                ))}
                <section>
                  <h2 className="mb-2 text-base font-bold">No caminho</h2>
                  <PoiChips category={poiCategory} loading={poiLoading} onPois={onPois} />
                  {poiCategory && !poiLoading && (
                    pois.length ? (
                      <ul className="mt-2 space-y-2" aria-label="Pontos de interesse próximos à rota">
                        {pois.map((poi) => (
                          <li key={poi.id} className="flex items-center gap-3 rounded-xl border border-edge bg-raised px-3 py-2">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold">{poi.name}</span>
                              <span className="block truncate text-xs text-muted">{poi.detail || POI_LABELS[poi.category]} · {fmtDistance(poi.distance)}</span>
                            </span>
                            <button type="button" onClick={() => onAddPoi(poi)} disabled={stops.length >= 6 || stops.some((stop) => stop.id === poi.id)} className="btn-quiet min-h-10 shrink-0 px-3 text-sm disabled:opacity-40">
                              {stops.some((stop) => stop.id === poi.id) ? "Adicionada" : "Adicionar"}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-sm text-muted">Nada mapeado perto da rota nesta categoria.</p>
                    )
                  )}
                </section>
                <p className="flex flex-wrap gap-x-5 text-sm font-semibold">
                  <a href={gmaps} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 underline">
                    Abrir no Google Maps <ExternalLink className="size-4" aria-hidden />
                  </a>
                  <a href={waze} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 underline">
                    Abrir no Waze <ExternalLink className="size-4" aria-hidden />
                  </a>
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Chip({ dot, children }: { dot: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-edge bg-night px-2.5 py-1 font-semibold">
      <span aria-hidden className={`size-2 rounded-full ${dot}`} />
      {children}
    </span>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className="h-10 rounded-full border border-edge bg-raised px-4 text-sm font-semibold aria-pressed:border-route aria-pressed:bg-route aria-pressed:text-night">
      {children}
    </button>
  );
}

function PoiChips({ category, loading, onPois }: { category: PoiCategory | null; loading: boolean; onPois: (c: PoiCategory | null) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {(["fuel", "restaurant", "snack", "cafe", "repair", "help", "toilets", "hotel", "charging", "pharmacy", "hospital", "parking"] as PoiCategory[]).map((c) => (
        <Toggle key={c} on={category === c} onClick={() => onPois(category === c ? null : c)}>
          {category === c && loading ? "Buscando…" : POI_LABELS[c]}
        </Toggle>
      ))}
    </div>
  );
}

function previewVoice(name: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance("Oi, Felipe. Sou a Muse, sua copiloto. Em duzentos metros, vire à direita.");
  u.lang = "pt-BR";
  const voice = speechSynthesis.getVoices().find((v) => v.name === name);
  if (voice) u.voice = voice;
  u.rate = 1.03;
  speechSynthesis.speak(u);
}

function VoicePicker({ settings, voiceOptions, onSettings }: { settings: Settings; voiceOptions: { name: string; lang: string }[]; onSettings: (patch: Partial<Settings>) => void }) {
  return (
    <section aria-label="Voz da copiloto">
      <h2 className="mb-1 text-base font-bold">Voz da Muse</h2>
      <p className="mb-2 text-sm text-muted">Toque em Ouvir para testar cada voz do celular e escolha a que você gostar.</p>
      <ul className="space-y-1.5">
        {[{ name: "__minha-voz__", lang: "sua voz gravada" }, { name: "", lang: "pt-BR" }, ...voiceOptions].map((voice) => {
          const on = voice.name === "__minha-voz__" ? settings.userVoiceDefault : !settings.userVoiceDefault && settings.voiceName === voice.name;
          return (
            <li key={voice.name || "auto"} className={`flex items-center gap-2 rounded-2xl border px-3 py-2 ${on ? "border-route bg-raised" : "border-edge"}`}>
              <button type="button" aria-pressed={on} onClick={() => onSettings(voice.name === "__minha-voz__" ? { userVoiceDefault: true } : { userVoiceDefault: false, voiceName: voice.name })} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-semibold">{voice.name === "__minha-voz__" ? "🎙 Minha voz" : voice.name || "Automática"}</span>
                <span className="block text-xs text-muted">{on ? "Usando esta voz" : voice.lang}</span>
              </button>
              {voice.name !== "__minha-voz__" && (
                <button type="button" onClick={() => previewVoice(voice.name)} className="btn-quiet min-h-9 shrink-0 px-3 text-sm font-bold">
                  Ouvir
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!voiceOptions.length && <p className="text-sm text-muted">Nenhuma voz em português encontrada neste aparelho ainda. Abra de novo em instantes.</p>}
    </section>
  );
}

function CalibrationSettings({ settings, onSettings }: { settings: Settings; onSettings: (patch: Partial<Settings>) => void }) {
  const odometerKm = useSyncExternalStore(
    () => () => {},
    () => getOdometerKm(),
    () => null,
  );
  const [kmInput, setKmInput] = useState("");
  const [savedKm, setSavedKm] = useState<number | null>(null);
  const shownKm = savedKm ?? odometerKm;
  const step = (delta: number) =>
    onSettings({ speedCorrectionKmh: Math.max(-30, Math.min(60, settings.speedCorrectionKmh + delta)) });
  return (
    <section aria-label="Configurar calibração" className="rounded-3xl border border-edge bg-raised/60 p-4">
      <h2 className="mb-1 text-base font-bold">Configurar</h2>
      <p className="mb-3 text-sm text-muted">Acerta o app com o carro: velocidade e quilometragem.</p>
      <div className="flex items-center justify-between gap-3 py-2">
        <span className="text-sm font-semibold">Correção da velocidade</span>
        <span className="flex items-center gap-2">
          <button type="button" aria-label="Diminuir correção da velocidade" onClick={() => step(-5)} className="btn-quiet min-h-10 px-3 font-bold">−5</button>
          <span className="num min-w-20 text-center font-bold">{settings.speedCorrectionKmh > 0 ? "+" : ""}{settings.speedCorrectionKmh} km/h</span>
          <button type="button" aria-label="Aumentar correção da velocidade" onClick={() => step(5)} className="btn-quiet min-h-10 px-3 font-bold">+5</button>
        </span>
      </div>
      <div className="flex items-center justify-between gap-3 py-2">
        <label htmlFor="odometro-km" className="text-sm font-semibold">
          Quilometragem do app{shownKm !== null ? `: ${shownKm.toFixed(1).replace(".", ",")} km` : ""}
        </label>
        <span className="flex items-center gap-2">
          <input
            id="odometro-km"
            inputMode="decimal"
            placeholder="km do carro"
            value={kmInput}
            onChange={(e) => setKmInput(e.target.value)}
            className="h-10 w-28 rounded-full border border-edge bg-raised px-3 text-sm"
          />
          <button
            type="button"
            className="btn-quiet min-h-10 px-3 font-bold"
            onClick={() => {
              const v = Number(kmInput.replace(",", "."));
              if (Number.isFinite(v) && v >= 0) setSavedKm(setOdometerKm(v));
            }}
          >
            Salvar
          </button>
        </span>
      </div>
    </section>
  );
}

/** Rota pelos nomes das cidades que o usuário quer passar, com opção de salvar. */
function CitiesRoute({ onCitiesRoute }: { onCitiesRoute: (names: string[], save: boolean) => void }) {
  const [text, setText] = useState("");
  const [save, setSave] = useState(true);
  const names = text.split(/[,;\n]/).map((n) => n.trim()).filter(Boolean);
  return (
    <section aria-label="Rota por cidades">
      <h2 className="mb-1 text-base font-bold">Rota por cidades</h2>
      <p className="mb-2 text-sm text-muted">Escreva as cidades na ordem que quer passar, separadas por vírgula. Ex.: Criciúma, Tubarão, Florianópolis</p>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Cidade de saída, cidades do caminho, destino"
        className="w-full rounded-2xl border border-edge bg-transparent px-3 py-2.5 text-sm"
      />
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        Salvar para navegar sem internet
      </label>
      <button
        type="button"
        disabled={names.length < 2}
        onClick={() => onCitiesRoute(names, save)}
        className="mt-2 w-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-2.5 text-sm font-extrabold text-[#06223d] disabled:opacity-40"
      >
        Gerar rota pelas cidades{save ? " e salvar" : ""}
      </button>
    </section>
  );
}

/** Gravar a própria voz para a navegação falar com ela nas frases principais. */
function UserVoiceRecorder({ settings, onSettings }: { settings: Settings; onSettings: (patch: Partial<Settings>) => void }) {
  const [recorded, setRecorded] = useState<Set<string>>(new Set());
  const [recording, setRecording] = useState("");
  useEffect(() => {
    void loadRecordings().then((m) => setRecorded(new Set(m.keys()))).catch(() => {});
  }, []);
  const record = async (id: string) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        void saveRecording(id, new Blob(chunks, { type: rec.mimeType })).then(() => {
          setRecorded((r) => new Set(r).add(id));
          window.dispatchEvent(new Event("nexus-voice-updated"));
        });
        setRecording("");
      };
      setRecording(id);
      rec.start();
      setTimeout(() => rec.state !== "inactive" && rec.stop(), 4000);
    } catch {
      setRecording("");
    }
  };
  return (
    <section aria-label="Minha voz na navegação">
      <h2 className="mb-1 text-base font-bold">Configurações · Minha voz</h2>
      <p className="mb-2 text-sm text-muted">Leia e grave cada frase, uma por uma (até 4 segundos). Sua voz vira o padrão do sistema na navegação.</p>
      <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={settings.userVoiceDefault} onChange={(e) => onSettings({ userVoiceDefault: e.target.checked })} />
        Usar minha voz como padrão do sistema
      </label>
      <details open={settings.userVoiceDefault}>
        <summary className="mb-2 cursor-pointer rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-2.5 text-center text-sm font-extrabold text-[#06223d]">
          🎙 Mudar voz — abrir todas as frases do GPS
        </summary>
      <ul className="space-y-1.5">
        {VOICE_PHRASES.map((phrase) => (
          <li key={phrase.id} className="flex items-center gap-2 rounded-2xl border border-edge px-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">“{phrase.label}”</span>
              <span className="block text-xs text-muted">{recorded.has(phrase.id) ? "Gravada ✓" : "Não gravada"}</span>
            </span>
            <button type="button" disabled={recording === phrase.id} onClick={() => void record(phrase.id)} className="btn-quiet min-h-9 shrink-0 px-3 text-sm font-bold disabled:opacity-50">
              {recording === phrase.id ? "Gravando…" : recorded.has(phrase.id) ? "Regravar" : "🎙 Gravar"}
            </button>
            {recorded.has(phrase.id) && (
              <button type="button" aria-label={`Apagar gravação ${phrase.label}`} onClick={() => void deleteRecording(phrase.id).then(() => setRecorded((r) => { const n = new Set(r); n.delete(phrase.id); return n; }))} className="shrink-0 px-1 text-muted">×</button>
            )}
          </li>
        ))}
      </ul>
      </details>
    </section>
  );
}
