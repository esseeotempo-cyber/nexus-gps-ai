"use client";

import { memo, useEffect, useRef, useState, type RefObject } from "react";
import type { NavEngine } from "@/lib/client/engine";
import { DriverWorld, type Camera } from "@/lib/client/world";
import type { NavState } from "@/lib/client/engine";

function DriverView({
  engine,
  routeKey,
  nav,
  camera,
}: {
  engine: RefObject<NavEngine | null>;
  /** Muda a cada nova rota para reconstruir o mundo. */
  routeKey: number;
  nav: RefObject<NavState | null>;
  camera: Camera;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<DriverWorld | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "unsupported">("loading");

  useEffect(() => {
    const e = engine.current;
    const c = canvas.current;
    if (!e || !c) return;
    let w: DriverWorld;
    try {
      w = new DriverWorld(c, e.route, e.path);
    } catch {
      queueMicrotask(() => setStatus("unsupported"));
      return;
    }
    world.current = w;
    w.onStatus = setStatus;
    const fit = () => w.resize(c.clientWidth, c.clientHeight);
    fit();
    const sizes = new ResizeObserver(fit);
    sizes.observe(c);
    let frame = 0;
    let last = performance.now();
    let speed = 0;
    let braking = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const cur = engine.current;
      if (!cur) return;
      const n = nav.current?.next;
      const pose = cur.pose;
      if (pose.speed < speed - 0.02) braking = 0.35;
      else braking = Math.max(0, braking - dt);
      speed = pose.speed;
      w.render(
        { pose, next: n ? { step: n.step, distance: Math.max(0, n.step.at - pose.at) } : null, braking: braking > 0 },
        dt,
      );
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      w.dispose();
      world.current = null;
    };
  }, [engine, nav, routeKey]);

  useEffect(() => {
    if (world.current) world.current.cameraMode = camera;
  }, [camera, routeKey]);

  return (
    <div className="absolute inset-0 bg-gradient-to-b from-sky-300 via-sky-100 to-emerald-100">
      <canvas ref={canvas} key={routeKey} className="size-full cursor-grab touch-none active:cursor-grabbing" aria-label="Visão 3D do motorista" />
      {status !== "ready" && (
        <div role="status" className="hud-glass absolute inset-x-6 top-[38%] mx-auto max-w-xs rounded-[1.5rem] px-5 py-4 text-center text-sm font-semibold text-white">
          {status === "loading" && "Montando a cidade em 3D…"}
          {status === "error" && <><p>Não foi possível carregar o cenário 3D agora.</p><button type="button" className="mt-3 rounded-full bg-gradient-to-r from-cyan-300 to-sky-400 px-5 py-2.5 text-sm font-extrabold text-[#06223d] shadow-lg" onClick={() => { const pose = engine.current?.pose; if (pose) world.current?.retryTiles([pose.lng, pose.lat]); }}>Tentar novamente</button></>}
          {status === "unsupported" && "Este aparelho não oferece WebGL. Use o mapa 2D."}
        </div>
      )}
    </div>
  );
}

export default memo(DriverView);
