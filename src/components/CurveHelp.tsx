"use client";

import { useEffect, useMemo, useRef } from "react";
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
  const showCurve = Boolean(curve && curve.in < 400);
  const showTurn = Boolean(
    !showCurve && next && next.distance < 300 && next.step.kind !== "arrive" && next.step.kind !== "depart",
  );

  const drawing = useMemo(() => {
    if (!route || (!showCurve && !showTurn)) return null;
    const centerAt = showCurve && curve ? (curve.at + curve.end) / 2 : next!.step.at;
    const from = Math.max(0, centerAt - 130);
    const to = centerAt + 130;
    // Distâncias acumuladas ao longo da rota.
    const pts: { x: number; y: number; at: number }[] = [];
    const seg: { lng: number; lat: number; at: number }[] = [];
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
        seg.push({ lng: route.coords[i][0], lat: route.coords[i][1], at: acc });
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
    const center = seg.reduce((best, p) => (Math.abs(p.at - centerAt) < Math.abs(best.at - centerAt) ? p : best), seg[0]);
    const carCoord = seg.reduce((best, p) => (Math.abs(p.at - carAt) < Math.abs(best.at - carAt) ? p : best), seg[0]);
    return { line: proj.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "), car, end: proj[proj.length - 1], seg, center, carCoord };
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
      <CurveMapImage drawing={drawing} dangerous={dangerous} />
      <p className="text-[10px] text-slate-400">Imagem do mapa © OpenStreetMap</p>
      <p className="text-2xl leading-none font-black">{distance} m</p>
      <p className="text-xs font-bold text-slate-200">
        Faça a curva a até <span className="text-base font-black text-emerald-300">{advisory} km/h</span>
      </p>
      <p className="text-[11px] text-slate-300">Reduza antes, acelere só na saída.</p>
    </aside>
  );
}

/** Imagem real do mapa na curva: blocos do OpenStreetMap com a rota por cima. */
function CurveMapImage({
  drawing,
  dangerous,
}: {
  drawing: { seg: { lng: number; lat: number; at: number }[]; center: { lng: number; lat: number }; carCoord: { lng: number; lat: number } };
  dangerous: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const centerKey = `${drawing.center.lng.toFixed(4)},${drawing.center.lat.toFixed(4)}`;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const W = c.width;
    const H = c.height;
    const Z = 17;
    const world = 256 * 2 ** Z;
    const px = (lng: number) => ((lng + 180) / 360) * world;
    const py = (lat: number) => {
      const r = (lat * Math.PI) / 180;
      return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * world;
    };
    const cx = px(drawing.center.lng);
    const cy = py(drawing.center.lat);
    ctx.fillStyle = "#dbe7d3";
    ctx.fillRect(0, 0, W, H);
    let alive = true;
    const drawRoute = () => {
      if (!alive) return;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      for (const [color, width] of [["#082f49", 13], [dangerous ? "#ef4444" : "#f59e0b", 7]] as const) {
        ctx.beginPath();
        drawing.seg.forEach((p, i) => {
          const x = px(p.lng) - cx + W / 2;
          const y = py(p.lat) - cy + H / 2;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      }
      // Flechas indicativas ao longo do traçado, apontando o sentido da entrada.
      const pts = drawing.seg.map((p) => ({ x: px(p.lng) - cx + W / 2, y: py(p.lat) - cy + H / 2 }));
      for (let i = 2; i < pts.length - 2; i += Math.max(2, Math.floor(pts.length / 5))) {
        const a = pts[i - 2];
        const b = pts[i + 2];
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.save();
        ctx.translate(pts[i].x, pts[i].y);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.lineTo(-7, -8);
        ctx.lineTo(-3, 0);
        ctx.lineTo(-7, 8);
        ctx.closePath();
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#0b3d91";
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      const carX = px(drawing.carCoord.lng) - cx + W / 2;
      const carY = py(drawing.carCoord.lat) - cy + H / 2;
      ctx.beginPath();
      ctx.arc(carX, carY, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#22d3ee";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    };
    const x0 = Math.floor((cx - W / 2) / 256);
    const x1 = Math.floor((cx + W / 2) / 256);
    const y0 = Math.floor((cy - H / 2) / 256);
    const y1 = Math.floor((cy + H / 2) / 256);
    let pending = 0;
    for (let tx = x0; tx <= x1; tx++) {
      for (let ty = y0; ty <= y1; ty++) {
        pending++;
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          if (alive) ctx.drawImage(img, tx * 256 - cx + W / 2, ty * 256 - cy + H / 2);
          if (--pending === 0) drawRoute();
        };
        img.onerror = () => {
          if (--pending === 0) drawRoute();
        };
        img.src = `https://tile.openstreetmap.org/${Z}/${tx}/${ty}.png`;
      }
    }
    if (!pending) drawRoute();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerKey, dangerous]);
  return (
    <canvas
      ref={canvas}
      width={300}
      height={560}
      className="h-[62vh] w-auto max-w-full rounded-2xl border-2 border-white/50 object-cover shadow-lg"
      role="img"
      aria-label="Imagem do mapa mostrando a forma da curva"
    />
  );
}
