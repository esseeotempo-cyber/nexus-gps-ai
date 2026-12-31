import type { LngLat, RouteOption } from "@/lib/types";

/**
 * Roteamento offline no aparelho: grafo montado das rotas já baixadas
 * (rota atual, alternativas e rotas salvas), com Dijkstra entre a posição
 * atual e o destino. Permite recalcular sem internet combinando os trechos
 * conhecidos — o motorista nunca fica sem caminho.
 */
const distM = (a: LngLat, b: LngLat) =>
  Math.hypot((b[0] - a[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (b[1] - a[1]) * 110540);

export function offlineRoute(from: LngLat, to: LngLat, sources: RouteOption[]): RouteOption | null {
  const nodes: LngLat[] = [];
  const adj = new Map<number, { to: number; w: number }[]>();
  const grid = new Map<string, number>();
  const cell = 0.0004; // ~40 m
  const nodeFor = (p: LngLat): number => {
    const gx = Math.round(p[0] / cell);
    const gy = Math.round(p[1] / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const id = grid.get(`${gx + dx},${gy + dy}`);
        if (id !== undefined && distM(nodes[id], p) < 45) return id;
      }
    }
    const id = nodes.length;
    nodes.push(p);
    grid.set(`${gx},${gy}`, id);
    return id;
  };
  const link = (a: number, b: number) => {
    if (a === b) return;
    const w = distM(nodes[a], nodes[b]);
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a)!.push({ to: b, w });
    adj.get(b)!.push({ to: a, w });
  };
  for (const route of sources) {
    let prev: number | null = null;
    for (const p of route.coords) {
      const id = nodeFor(p);
      if (prev !== null) link(prev, id);
      prev = id;
    }
  }
  if (!nodes.length) return null;
  const nearest = (p: LngLat) => {
    let best = 0;
    let bestD = Infinity;
    nodes.forEach((n, i) => {
      const d = distM(n, p);
      if (d < bestD) { bestD = d; best = i; }
    });
    return { id: best, d: bestD };
  };
  const start = nearest(from);
  const goal = nearest(to);
  if (start.d > 3000 || goal.d > 3000) return null;
  // Dijkstra com heap binário simples.
  const dist = new Array<number>(nodes.length).fill(Infinity);
  const prevNode = new Array<number>(nodes.length).fill(-1);
  dist[start.id] = 0;
  const heap: [number, number][] = [[0, start.id]];
  while (heap.length) {
    const [d, u] = heap.shift()!;
    if (d > dist[u]) continue;
    if (u === goal.id) break;
    for (const e of adj.get(u) ?? []) {
      const nd = d + e.w;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        prevNode[e.to] = u;
        heap.push([nd, e.to]);
        heap.sort((a, b) => a[0] - b[0]);
      }
    }
  }
  if (!Number.isFinite(dist[goal.id])) return null;
  const path: LngLat[] = [];
  for (let u = goal.id; u !== -1; u = prevNode[u]) path.push(nodes[u]);
  path.reverse();
  const coords: LngLat[] = [from, ...path, to];
  let distance = 0;
  for (let i = 1; i < coords.length; i++) distance += distM(coords[i - 1], coords[i]);
  const base = sources[0];
  return {
    ...base,
    id: `offline-${Date.now()}`,
    via: "Rota offline (aparelho)",
    coords,
    distance,
    duration: distance / 13.9, // ~50 km/h média
    delay: 0,
    steps: [
      { kind: "depart", dir: "straight", name: "Siga pela rota offline", ref: "", at: 0 },
      { kind: "arrive", dir: "straight", name: "Destino", ref: "", at: distance },
    ],
    curves: base.curves.filter((c) => c.at < distance),
    incidents: [],
    tags: ["offline"],
  };
}
