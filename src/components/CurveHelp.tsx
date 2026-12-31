"use client";

import { useMemo } from "react";
import type { NavState } from "@/lib/client/engine";
import type { RouteOption } from "@/lib/types";

/**
 * Ajuda de curva (estilo Siga GPS): chegando perto da curva/manobra, a tela
 * divide e o lado direito mostra como a curva é — desenho do traçado real,
 * lado, distância e velocidade recomendada — em todos os modos de visão.
 */
export default function CurveHelp({ nav, route }: { nav: NavState; route: RouteOption | null }) {
  const curve = nav.curve;
  const next = nav.next;
  const showCurve = Boolean(curve && curve.in < 240);
  const showTurn = Boolean(
    !showCurve && next && next.distance < 170 && next.step.kind !== "arrive" && next.step.kind !== "depart",
  );

  const drawing = useMemo(() => {
    if (!route || (!showCurve && !showTurn)) return null;
    const centerAt = showCurve && curve ? (curve.at + curve.end) / 2 : next!.step.at;
    const from = Math.max(0, centerAt - 130);
    const to = centerAt + 130;
    // Distâncias acumuladas ao longo da rota.
    const pts: { x: number; y: number; at: number }[] = [];
    let acc = 0;
    const kx = 111320 * Math.cos((route.coords[0][1] * Math.PI) / 180);
    for (let i = 0; i < route.coords.length; i++) {
      if (i > 0) {
        const dx = (route.coords[i][0] - route.coords[i - 1][0]) * kx;
        const dy = (route.coords[i][1] - route.coords[i - 1][1]) * 110540;
        acc += Math.hypot(dx, dy);
      }
      if (acc >= from && acc <= to) {
        pts.push({ x: route.coords[i][0] * kx, y: -route.coords[i][1] * 110540, at: acc });
      }
      if (acc > to) break;
    }
    if (pts.length < 3) return null;
    // Gira para a entrada da curva apontar para cima.
    const a = pts[0];
    const b = pts[Math.min(4, pts.length - 1)];
    const ang = Math.atan2(b.x - a.x, -(b.y - a.y));
    const cos = Math.cos(-ang);
    const sin = Math.sin(-ang);
    const rot = pts.map((p) => {
      const dx = p.x - a.x;
      const dy = p.y - a.y;
      return { x: dx * cos - dy * sin, y: dx * sin + dy * cos, at: p.at };
    });
    const xs = rot.map((p) => p.x);
    const ys = rot.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const scale = 150 / Math.max(maxX - minX, maxY - minY, 1);
    const proj = rot.map((p) => ({
      x: 85 + (p.x - (minX + maxX) / 2) * scale,
      y: 95 + (p.y - (minY + maxY) / 2) * scale,
      at: p.at,
    }));
    const carAt = nav.at;
    const car = proj.reduce((best, p) => (Math.abs(p.at - carAt) < Math.abs(best.at - carAt) ? p : best), proj[0]);
    return { line: proj.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "), car, end: proj[proj.length - 1] };
  }, [route, showCurve, showTurn, curve, next, nav.at]);

  if ((!showCurve && !showTurn) || !drawing) return null;

  const side = showCurve && curve ? curve.side : next!.step.dir.includes("left") ? "left" : "right";
  const distance = Math.round(showCurve && curve ? curve.in : next!.distance);
  const advisory = showCurve && curve ? curve.advisory : next!.step.dir.includes("sharp") ? 20 : 30;
  const dangerous = Boolean(showCurve && curve?.dangerous);

  return (
    <aside
      aria-label="Ajuda de curva"
      className="hud-glass absolute top-0 right-0 z-20 flex h-full w-[42%] max-w-56 flex-col items-center justify-center gap-1 rounded-l-3xl px-3 text-center text-white"
    >
      <p className={`text-sm font-black ${dangerous ? "text-red-300" : "text-amber-200"}`}>
        {dangerous ? "⚠ Curva perigosa" : "Curva"} à {side === "left" ? "esquerda" : "direita"}
      </p>
      <svg viewBox="0 0 170 190" className="w-full max-w-40" role="img" aria-label={`Desenho da curva à ${side === "left" ? "esquerda" : "direita"}`}>
        <polyline points={drawing.line} fill="none" stroke="#082f49" strokeWidth="17" strokeLinecap="round" strokeLinejoin="round" />
        <polyline points={drawing.line} fill="none" stroke={dangerous ? "#f87171" : "#f59e0b"} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={drawing.car.x} cy={drawing.car.y} r="7" fill="#22d3ee" stroke="#fff" strokeWidth="2.5" />
        <circle cx={drawing.end.x} cy={drawing.end.y} r="5" fill="#fff" />
      </svg>
      <p className="text-2xl leading-none font-black">{distance} m</p>
      <p className="text-xs font-bold text-slate-200">
        Faça a curva a até <span className="text-base font-black text-emerald-300">{advisory} km/h</span>
      </p>
      <p className="text-[11px] text-slate-300">Reduza antes, acelere só na saída.</p>
    </aside>
  );
}
