"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { api, errorText } from "@/lib/client/api";
import { fmtAgo, fmtDistance, fmtTime } from "@/lib/format";

const PointMap = dynamic(() => import("./PointMap"), { ssr: false });

type Data = { driver: string; destName: string; destLat: number; destLng: number; lat: number; lng: number; remainingM: number; eta: string; simulated: boolean; arrived: boolean; updatedAt: string };

export default function ShareView({ token }: { token: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<Data>(`/api/share/${encodeURIComponent(token)}`)
        .then((d) => {
          if (!alive) return;
          setData(d);
          setError("");
        })
        .catch((err) => alive && setError(errorText(err)));
    void load();
    const t = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [token]);

  if (error)
    return (
      <main className="grid min-h-dvh place-content-center gap-2 px-6 text-center">
        <h1 className="text-3xl font-bold">Viagem indisponível</h1>
        <p className="text-lg text-muted">{error}</p>
      </main>
    );
  if (!data) return <main className="grid min-h-dvh place-content-center text-lg">Carregando viagem…</main>;
  return (
    <main className="flex h-dvh flex-col">
      <header className="bg-panel px-5 py-5">
        {data.simulated && <p className="mb-1 font-bold text-amber">Simulação: a posição não é real</p>}
        <h1 className="text-2xl leading-snug font-bold">
          {data.arrived ? `${data.driver} chegou a ${data.destName}` : `${data.driver} está a caminho de ${data.destName}`}
        </h1>
        {!data.arrived && (
          <p className="num mt-1 text-lg">
            Chegada prevista às <strong className="text-[#6ff0b4]">{fmtTime(data.eta)}</strong>, faltam {fmtDistance(data.remainingM)}
          </p>
        )}
        <p className="mt-1 text-sm text-muted">Atualizado {fmtAgo(data.updatedAt)}</p>
      </header>
      <div className="min-h-0 flex-1">
        <PointMap point={[data.lng, data.lat]} target={[data.destLng, data.destLat]} className="h-full rounded-none" />
      </div>
    </main>
  );
}
