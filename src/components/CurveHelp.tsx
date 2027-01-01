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
        {dangerous ? "⚠ Curva perigosa" : showCurve ? "Curva" : "Entrada/saída"} à {side === "left" ? "esquerda" : "direita"}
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

/**
 * Imagem real do mapa na curva (blocos do OpenStreetMap) com o traçado por
 * cima em animação 3D alto relevo: faixa extrudada com sombra, brilho
 * pulsante vivo e chevrons fluindo no sentido da entrada/saída.
 */
function CurveMapImage({
  drawing,
  dangerous,
}: {
  drawing: { seg: { lng: number; lat: number; at: number }[]; center: { lng: number; lat: number }; carCoord: { lng: number; lat: number } };
  dangerous: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const live = useRef(drawing);
  useEffect(() => {
    live.current = drawing;
  }, [drawing]);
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
    const drawRoute = () => {}; // traçado animado vai no canvas de cima (alto relevo)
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

  // Animação 3D alto relevo sobre o mapa: extrusão com sombra, pulso luminoso
  // e chevrons fluindo. Pausa sozinha quando a ajuda fecha (cleanup) ou a
  // tela apaga; respeita "reduzir movimento" desenhando um quadro só.
  useEffect(() => {
    const c = overlay.current;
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
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const frame = (now: number) => {
      const d = live.current;
      const cx = px(d.center.lng);
      const cy = py(d.center.lat);
      // Reamostra o traçado (máx. ~140 pontos) com comprimentos acumulados.
      const raw = d.seg.map((p) => ({ x: px(p.lng) - cx + W / 2, y: py(p.lat) - cy + H / 2 }));
      const step = Math.max(1, Math.floor(raw.length / 140));
      const pts = raw.filter((_, i) => i % step === 0 || i === raw.length - 1);
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      const total = cum[cum.length - 1] || 1;
      const atDist = (s: number) => {
        const target = Math.max(0, Math.min(total, s));
        let i = 1;
        while (i < cum.length - 1 && cum[i] < target) i++;
        const segLen = cum[i] - cum[i - 1] || 1;
        const f = (target - cum[i - 1]) / segLen;
        return {
          x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f,
          y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f,
          ang: Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x),
        };
      };
      const path = (dy: number) => {
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y + dy) : ctx.lineTo(p.x, p.y + dy)));
      };
      const pulse = 0.5 + 0.5 * Math.sin(now / 260); // pulso vivo ~2,4 Hz suave
      ctx.clearRect(0, 0, W, H);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      // Sombra projetada + paredes da extrusão (alto relevo).
      ctx.save();
      ctx.shadowColor = "rgba(2,20,40,0.55)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 10;
      path(9);
      ctx.strokeStyle = dangerous ? "#7f1d1d" : "#92400e";
      ctx.lineWidth = 17;
      ctx.stroke();
      ctx.restore();
      for (const [dy, color] of [[7, dangerous ? "#991b1b" : "#b45309"], [4, dangerous ? "#b91c1c" : "#d97706"]] as const) {
        path(dy);
        ctx.strokeStyle = color;
        ctx.lineWidth = 16;
        ctx.stroke();
      }
      // Halo luminoso pulsante.
      path(0);
      ctx.strokeStyle = dangerous ? `rgba(239,68,68,${0.35 + pulse * 0.4})` : `rgba(245,158,11,${0.35 + pulse * 0.4})`;
      ctx.lineWidth = 24 + pulse * 7;
      ctx.stroke();
      // Topo da faixa: borda branca + degradê vivo.
      path(0);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 16;
      ctx.stroke();
      const grad = ctx.createLinearGradient(0, H, 0, 0);
      if (dangerous) {
        grad.addColorStop(0, "#f97316");
        grad.addColorStop(1, "#ef4444");
      } else {
        grad.addColorStop(0, "#f59e0b");
        grad.addColorStop(0.6, "#facc15");
        grad.addColorStop(1, "#22d3ee");
      }
      path(0);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 11;
      ctx.stroke();
      // Chevrons fluindo no sentido da viagem (entrada -> saída).
      const spacing = 46;
      const offset = reduced ? 0 : (now / 9) % spacing;
      for (let s = offset; s < total; s += spacing) {
        const p = atDist(s);
        const scale = 1 + pulse * 0.18;
        ctx.save();
        ctx.translate(p.x, p.y - 2);
        ctx.rotate(p.ang);
        ctx.scale(scale, scale);
        ctx.shadowColor = "rgba(2,20,40,0.6)";
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 3;
        ctx.beginPath();
        ctx.moveTo(12, 0);
        ctx.lineTo(-8, -9);
        ctx.lineTo(-3, 0);
        ctx.lineTo(-8, 9);
        ctx.closePath();
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#0b3d91";
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      // Carro com anéis pulsantes.
      const carX = px(d.carCoord.lng) - cx + W / 2;
      const carY = py(d.carCoord.lat) - cy + H / 2;
      if (!reduced) {
        for (const k of [0, 0.5]) {
          const f = ((now / 1100 + k) % 1);
          ctx.beginPath();
          ctx.arc(carX, carY, 10 + f * 22, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(34,211,238,${0.75 * (1 - f)})`;
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.arc(carX, carY, 9, 0, Math.PI * 2);
      ctx.fillStyle = "#22d3ee";
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      if (!reduced) raf = requestAnimationFrame(frame); // rAF pausa com a tela apagada
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [dangerous]);

  return (
    <div className="relative h-[62vh] max-w-full" style={{ aspectRatio: "300 / 560" }}>
      <canvas
        ref={canvas}
        width={300}
        height={560}
        className="absolute inset-0 h-full w-full rounded-2xl border-2 border-white/50 object-cover shadow-lg"
        role="img"
        aria-label="Imagem do mapa mostrando a forma da curva"
      />
      <canvas ref={overlay} width={300} height={560} className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl" aria-hidden="true" />
    </div>
  );
}
