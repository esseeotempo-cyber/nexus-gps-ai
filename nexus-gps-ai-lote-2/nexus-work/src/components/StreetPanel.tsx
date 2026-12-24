"use client";

import { Camera, ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "@/lib/client/api";
import { fmtDistance } from "@/lib/format";
import type { LngLat, StreetPhoto } from "@/lib/types";

export type StreetTarget = { point: LngLat; heading: number | null; crossing: string | null };

function FlatPhoto({ photo, onBroken }: { photo: StreetPhoto; onBroken: () => void }) {
  const [pan, setPan] = useState(0);
  const drag = useRef<number | null>(null);
  return (
    // As fotos são planas: arrastar percorre o enquadramento, não gira 360°.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={photo.url}
      alt={`Foto da rua registrada em ${photo.takenAt ?? "data não informada"}`}
      draggable={false}
      onError={onBroken}
      referrerPolicy="no-referrer"
      className="fade-in absolute inset-y-0 left-1/2 h-full w-[130%] max-w-none cursor-grab touch-none object-cover select-none active:cursor-grabbing"
      // A miniatura aparece enquanto a foto grande carrega.
      style={{ transform: `translateX(calc(-50% + ${pan}%))`, background: `center / cover url("${photo.thumb}")` }}
      onPointerDown={(e) => {
        drag.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current === null) return;
        const dx = ((e.clientX - drag.current) / e.currentTarget.clientWidth) * 100;
        drag.current = e.clientX;
        setPan((p) => Math.max(-11.5, Math.min(11.5, p + dx)));
      }}
      onPointerUp={() => (drag.current = null)}
    />
  );
}

function Panorama({ photo, onBroken }: { photo: StreetPhoto; onBroken: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    let stop = () => {};
    let cancelled = false;
    void import("three").then((THREE) => {
      if (cancelled) return;
      const renderer = new THREE.WebGLRenderer({ canvas: c });
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
      const geometry = new THREE.SphereGeometry(10, 48, 32).scale(-1, 1, 1);
      const texture = new THREE.TextureLoader().setCrossOrigin("anonymous").load(photo.url, draw, undefined, () => setFailed(true));
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.MeshBasicMaterial({ map: texture });
      scene.add(new THREE.Mesh(geometry, material));
      let yaw = 0;
      let pitch = 0;
      let last: { x: number; y: number } | null = null;
      function draw() {
        camera.lookAt(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
        renderer.render(scene, camera);
      }
      const size = new ResizeObserver(() => {
        renderer.setSize(c.clientWidth, c.clientHeight, false);
        camera.aspect = c.clientWidth / Math.max(1, c.clientHeight);
        camera.updateProjectionMatrix();
        draw();
      });
      size.observe(c);
      const down = (e: PointerEvent) => {
        last = { x: e.clientX, y: e.clientY };
        c.setPointerCapture(e.pointerId);
      };
      const move = (e: PointerEvent) => {
        if (!last) return;
        yaw -= (e.clientX - last.x) * 0.004;
        pitch = Math.max(-1.3, Math.min(1.3, pitch + (e.clientY - last.y) * 0.004));
        last = { x: e.clientX, y: e.clientY };
        draw();
      };
      const up = () => (last = null);
      c.addEventListener("pointerdown", down);
      c.addEventListener("pointermove", move);
      c.addEventListener("pointerup", up);
      stop = () => {
        size.disconnect();
        c.removeEventListener("pointerdown", down);
        c.removeEventListener("pointermove", move);
        c.removeEventListener("pointerup", up);
        texture.dispose();
        material.dispose();
        geometry.dispose();
        renderer.dispose();
      };
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [photo.url]);
  if (failed) return <FlatPhoto photo={photo} onBroken={onBroken} />;
  return <canvas ref={canvas} className="fade-in absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing" aria-label="Panorama 360°. Arraste para girar." />;
}

export default function StreetPanel({ getTarget, moving, onClose }: { getTarget: () => StreetTarget; moving: boolean; onClose: () => void }) {
  const [photos, setPhotos] = useState<StreetPhoto[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [target, setTarget] = useState<StreetTarget>(getTarget);
  const last = useRef<LngLat | null>(null);
  const busy = useRef(false);
  const get = useRef(getTarget);
  useEffect(() => {
    get.current = getTarget;
  });

  const refresh = useCallback(async () => {
    const t = get.current();
    const prev = last.current;
    const moved = prev ? Math.hypot((t.point[0] - prev[0]) * 98000, (t.point[1] - prev[1]) * 110574) : Infinity;
    if (busy.current || moved < 35) return;
    busy.current = true;
    last.current = t.point;
    try {
      const h = t.heading === null ? "" : `&heading=${Math.round(t.heading)}`;
      const r = await api<{ photos: StreetPhoto[]; failed: string[] }>(`/api/imagery?lat=${t.point[1].toFixed(5)}&lng=${t.point[0].toFixed(5)}${h}`);
      if (!r.photos.length && r.failed.length > 1) throw new Error("Os acervos de fotos não responderam.");
      setPhotos(r.photos);
      setChosen(null);
      setTarget(t);
      setState("ready");
    } catch (err) {
      last.current = null;
      setError(errorText(err));
      setState("error");
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 2600);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  // O acervo às vezes lista fotos cujo arquivo sumiu: passa para a próxima.
  const drop = (id: string) => setPhotos((all) => all.filter((p) => p.id !== id));
  const photo = photos.find((p) => p.id === chosen) ?? photos[0] ?? null;
  const [lng, lat] = target.point;
  const streetView = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}${target.heading === null ? "" : `&heading=${Math.round(target.heading)}`}`;

  return (
    <section aria-label="Fotos reais da rua" className="flex h-full flex-col bg-night">
      <div className="relative min-h-0 flex-1 overflow-hidden bg-[#141936]">
        {photo ? (
          photo.panorama ? (
            <Panorama key={photo.id} photo={photo} onBroken={() => drop(photo.id)} />
          ) : (
            <FlatPhoto key={photo.id} photo={photo} onBroken={() => drop(photo.id)} />
          )
        ) : (
          <div className="grid h-full place-content-center gap-2 px-8 text-center">
            {state === "loading" && <p className="text-lg">Procurando fotos desta rua…</p>}
            {state === "error" && <p className="text-lg text-danger">{error}</p>}
            {state === "ready" && (
              <>
                <p className="text-lg font-bold">Sem foto real neste ponto</p>
                <p className="mx-auto max-w-xs text-muted">
                  {moving ? "A visão 3D ao lado é uma simulação gerada a partir do mapa. Novas fotos aparecem conforme você avança." : "Nenhum acervo aberto cobre esta rua a até 80 m."}
                </p>
              </>
            )}
          </div>
        )}
        {photo && target.crossing && (
          <p className="absolute top-3 left-3 max-w-[70%] rounded-lg bg-sign px-3 py-1.5 text-base font-semibold">{target.crossing}</p>
        )}
        <button type="button" onClick={onClose} aria-label="Fechar fotos" className="absolute top-3 right-3 grid size-11 place-items-center rounded-full bg-panel hover:bg-raised">
          <X className="size-5" aria-hidden />
        </button>
        {photo && photos.length > 1 && (
          <ul className="absolute inset-x-3 bottom-3 flex gap-2 overflow-x-auto short:hidden">
            {photos.slice(0, 6).map((p) => (
              <li key={p.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => setChosen(p.id)}
                  aria-pressed={p.id === photo.id}
                  aria-label={`Foto a ${fmtDistance(p.distance)}, ${p.takenAt ?? "sem data"}`}
                  className="block h-12 w-18 overflow-hidden rounded-lg border-2 border-white/40 aria-pressed:border-route"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.thumb} alt="" onError={() => drop(p.id)} referrerPolicy="no-referrer" loading="lazy" className="size-full object-cover" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-sm text-muted">
        {photo ? (
          <p className="flex items-center gap-1.5">
            <Camera className="size-4 shrink-0" aria-hidden />
            <span>
              Foto de {photo.takenAt ? new Date(`${photo.takenAt}T12:00:00`).toLocaleDateString("pt-BR") : "data não informada"}, não é ao vivo.{" "}
              <a href={photo.link} target="_blank" rel="noreferrer" className="underline">
                {photo.provider}
              </a>{" "}
              {photo.license}
            </span>
          </p>
        ) : (
          <span>Acervos: KartaView e Panoramax</span>
        )}
        <a href={streetView} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1 font-semibold text-ink underline">
          Google Street View <ExternalLink className="size-4" aria-hidden />
        </a>
      </div>
    </section>
  );
}
