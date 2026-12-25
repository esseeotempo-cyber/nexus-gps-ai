"use client";

import { useEffect, useState } from "react";
import { Cloud, CloudFog, CloudRain, Sun, Wind } from "lucide-react";
import { api } from "@/lib/client/api";

type Weather = {
  temperature: number;
  label: string;
  wet: boolean;
  wind: number;
  precipitation: number;
  risk: "baixo" | "moderado" | "alto";
  advice: string;
  hours: { time: string; temperature: number; precipitation: number; code: number; wind: number }[];
};

export default function WeatherAdvice({ lat, lng }: { lat: number; lng: number }) {
  const [weather, setWeather] = useState<Weather | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => api<Weather>(`/api/weather?lat=${lat}&lng=${lng}`)
      .then((data) => { if (alive) { setWeather(data); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    void load();
    const timer = setInterval(load, 15 * 60 * 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [lat, lng]);

  if (!weather) return (
    <section className="mx-4 mt-3 rounded-xl border border-edge bg-raised p-3" aria-live="polite">
      <p className="text-sm text-muted">{failed ? "Previsão do tempo indisponível no momento." : "Consultando previsão do tempo..."}</p>
    </section>
  );

  const riskClass = weather.risk === "alto" ? "border-danger/50 bg-danger/10" : weather.risk === "moderado" ? "border-amber/50 bg-amber/10" : "border-ok/40 bg-ok/5";
  return (
    <section className={`mx-4 mt-3 rounded-xl border p-3 ${riskClass}`} aria-label="Previsão do tempo e orientação de direção">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {weather.label.includes("neblina") ? <CloudFog className="size-5 shrink-0" aria-hidden /> : weather.label.includes("chuva") || weather.label.includes("garoa") || weather.label.includes("tempestade") ? <CloudRain className="size-5 shrink-0" aria-hidden /> : weather.label.includes("limpo") ? <Sun className="size-5 shrink-0" aria-hidden /> : <Cloud className="size-5 shrink-0" aria-hidden />}
          <div className="min-w-0">
            <p className="text-sm font-bold">Clima para dirigir</p>
            <p className="truncate text-xs text-muted">{weather.label} · {weather.temperature}°C</p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-panel px-2.5 py-1 text-xs font-bold uppercase">Risco {weather.risk}</span>
      </div>
      <p className="mt-2 text-sm leading-relaxed">{weather.advice}</p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1"><CloudRain className="size-3.5" aria-hidden /> Chuva: {weather.precipitation}%</span>
        <span className="inline-flex items-center gap-1"><Wind className="size-3.5" aria-hidden /> Vento: {weather.wind} km/h</span>
      </div>
      {weather.hours.length > 0 && (
        <div className="mt-3 border-t border-edge/70 pt-2">
          <p className="mb-2 text-xs font-semibold">Próximas horas</p>
          <div className="grid grid-cols-4 gap-1.5">
            {weather.hours.slice(0, 4).map((hour) => (
              <div key={hour.time} className="rounded-lg bg-panel/70 px-1 py-2 text-center">
                <p className="text-xs text-muted">{hour.time}</p>
                <p className="text-sm font-bold">{hour.temperature}°</p>
                <p className="text-[10px] text-muted">{hour.precipitation}% chuva</p>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="mt-2 text-[10px] text-muted">Previsão meteorológica, não substitui alertas oficiais nem avaliação das condições reais da estrada.</p>
    </section>
  );
}
