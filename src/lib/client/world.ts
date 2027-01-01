import { classifyRings, VectorTile, type VectorTileLayer } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import * as THREE from "three";
import { type Path, spanAt } from "@/lib/geo";
import type { LngLat, RouteOption, Step } from "@/lib/types";
import type { Pose } from "./engine";

const TILEJSON = "https://tiles.openfreemap.org/planet";
const Z = 14;
const KY = 110574;

const C = {
  // Paleta viva de dia claro: verde fresco, água azul e asfalto grafite,
  // para a cena 3D não parecer cinza/apagada.
  ground: 0x7cab63, // terreno verde-acinzentado
  green: 0x57b25e, // gramados vivos
  wood: 0x2e7d46,
  water: 0x1d9bd8, // água azul viva
  sidewalk: 0xd8d3c3, // calçadas claras
  road: 0x3d4348, // asfalto urbano
  bigRoad: 0x343a40,
  service: 0x4a5054,
  path: 0xcbbfa3,
  line: 0xe8e8df, // sinalização viária branca
  yellow: 0xe5bd45, // amarelo de sinalização brasileira
  deckSide: 0x7d8290,
  route: 0x0284c7, // azul de navegação de alto contraste
  fog: 0xcfe8f7, // atmosfera diurna azulada
};

type P2 = [number, number];

const WIDTH: Record<string, [oneway: number, twoway: number]> = {
  motorway: [10.5, 14],
  trunk: [10.5, 13],
  primary: [9, 12],
  secondary: [7.6, 11],
  tertiary: [7, 9.4],
  minor: [6, 7.4],
  busway: [4, 7],
  service: [3.6, 4.4],
  track: [3, 3],
  path: [1.8, 1.8],
};

/** Polilinha com distância acumulada em metros locais. */
class Line {
  readonly cum: number[] = [0];
  readonly len: number;
  constructor(readonly pts: P2[]) {
    for (let i = 1; i < pts.length; i++)
      this.cum.push(this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.len = this.cum[this.cum.length - 1];
  }
  at(s: number): { x: number; z: number; tx: number; tz: number } {
    const d = Math.max(0, Math.min(this.len, s));
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < d) i++;
    const [ax, az] = this.pts[i - 1];
    const [bx, bz] = this.pts[i];
    const seg = this.cum[i] - this.cum[i - 1] || 1;
    const f = (d - this.cum[i - 1]) / seg;
    return { x: ax + (bx - ax) * f, z: az + (bz - az) * f, tx: (bx - ax) / seg, tz: (bz - az) / seg };
  }
}

/** Acumulador de geometria para agrupar milhares de formas em poucas chamadas. */
class Buf {
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  nor: number[] = [];
  idx: number[] = [];
  get n() {
    return this.pos.length / 3;
  }
  v(x: number, y: number, z: number) {
    this.pos.push(x, y, z);
    return this.n - 1;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }
  geometry(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    if (this.col.length) g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    if (this.uv.length) g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.nor.length) g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setIndex(this.idx);
    return g;
  }
}

function ribbon(buf: Buf, pts: P2[], half: number, y: number | number[] = 0, uvStart?: { s: number; scale: number }) {
  let prev: [number, number] | null = null;
  let s = uvStart?.s ?? 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const p = pts[i];
    const inLen = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1;
    const outLen = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const ix = i ? (p[0] - a[0]) / inLen : (b[0] - p[0]) / outLen;
    const iz = i ? (p[1] - a[1]) / inLen : (b[1] - p[1]) / outLen;
    const ox = i < pts.length - 1 ? (b[0] - p[0]) / outLen : ix;
    const oz = i < pts.length - 1 ? (b[1] - p[1]) / outLen : iz;
    let nx = -(iz + oz);
    let nz = ix + ox;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const m = half / Math.max(0.45, nx * -iz + nz * ix);
    const h = Array.isArray(y) ? y[i] : y;
    const l = buf.v(p[0] - nx * m, h, p[1] - nz * m);
    const r = buf.v(p[0] + nx * m, h, p[1] + nz * m);
    if (uvStart) {
      if (i) s += inLen;
      buf.uv.push(0, s / uvStart.scale, 1, s / uvStart.scale);
    }
    if (prev) buf.idx.push(prev[0], prev[1], r, prev[0], r, l);
    prev = [l, r];
  }
}

function disc(buf: Buf, x: number, z: number, r: number) {
  const c = buf.v(x, 0, z);
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    buf.v(x + Math.cos(a) * r, 0, z + Math.sin(a) * r);
  }
  for (let i = 0; i < n; i++) buf.idx.push(c, c + 1 + ((i + 1) % n), c + 1 + i);
}

const hash = (a: number, b: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

type Seg = {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  w: number;
  oneway: boolean;
  bridge: boolean;
  ha: number;
  hb: number;
};

type Tile = { key: string; group: THREE.Group; ox: number; oz: number; segs: Map<string, Seg[]>; labels: THREE.Sprite[] };

const CELL = 48;
const cellKey = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

export type Camera = "chase" | "cockpit";

export type WorldFrame = {
  pose: Pose;
  next: { step: Step; distance: number } | null;
  braking: boolean;
};

export class DriverWorld {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(64, 1, 0.3, 1150); // só o que se vê: além da névoa não desenha
  private surface = new THREE.Group();
  private underground = new THREE.Group();
  private dynamic = new THREE.Group();
  private sky: THREE.Mesh;
  private sun: THREE.DirectionalLight | null = null;
  private sunOffset = new THREE.Vector3();
  private car: ReturnType<typeof buildCar>;
  private cockpit: THREE.Group;
  private tiles = new Map<string, Tile>();
  private raw = new Map<string, ArrayBuffer>();
  private pending = new Set<string>();
  private queue: { key: string; x: number; y: number; data: ArrayBuffer }[] = [];
  private failedUntil = 0;
  private template: string | null = null;
  private tileJsonPromise: Promise<string> | null = null;
  private contextLost = false;
  private kx: number;
  private path: Path;
  private corridor = new Set<string>();
  private samples: { from: number; pts: P2[]; ys: number[]; tunnel: boolean[] } | null = null;
  private samplesAt = -1e9;
  private samplesTurn = "";
  private origin: P2 = [0, 0];
  private dirty = true;
  private lastTileCheck = 0;
  private disposed = false;
  private initialTileTimer: ReturnType<typeof setTimeout> | null = null;
  private routeTexture: THREE.CanvasTexture;
  private mats: ReturnType<typeof createMaterials>;
  private arrow: THREE.Mesh | null = null;
  private sign: { sprite: THREE.Sprite; text: string } | null = null;
  private pins: { sprite: THREE.Sprite; x: number; z: number }[] = [];
  private camHeight = 3.4;
  private camPos: THREE.Vector3 | null = null;
  private camLook: THREE.Vector3 | null = null;
  private camBack = 8.8;
  private yaw = 0;
  private yawGoal = 0;
  private dragX: number | null = null;
  cameraMode: Camera = "chase";
  private clipmaps: THREE.Mesh[] = [];
  private fx = new THREE.Group();
  private carQuat = new THREE.Quaternion();
  private prevHeading = 0;
  onStatus: (s: "loading" | "ready" | "error") => void = () => {};

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly route: RouteOption,
    path: Path,
  ) {
    this.path = path;
    const lat0 = route.coords[0]?.[1] ?? 0;
    this.kx = Math.max(1, 111320 * Math.cos((lat0 * Math.PI) / 180));
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.3)); // fluidez > nitidez extrema
    // Sombras suaves limitadas às extrusões e ao solo para conter o custo no Android.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
    this.routeTexture = chevronTexture(maxAniso);
    this.mats = createMaterials(this.routeTexture, maxAniso);
    // Luz, céu e névoa sincronizados por horário do device.
    const hour = new Date().getHours();
    const isNight = hour < 6 || hour >= 20;
    const fogColor = isNight ? 0x202b38 : C.fog;
    this.scene.background = new THREE.Color(fogColor);
    this.scene.fog = new THREE.Fog(fogColor, 220, 1250);
    this.sky = buildSky(isNight);
    this.scene.add(this.sky, this.surface, this.underground, this.dynamic);
    const hemiTop = isNight ? 0x2a3450 : 0xeef4ff;
    const hemiBottom = isNight ? 0x1a1e2e : 0xb7d7a8;
    const hemiIntensity = isNight ? 0.85 : 1.55;
    const sunColor = isNight ? 0x8da0ff : 0xfff2e0;
    const sunIntensity = isNight ? 0.55 : 2.5;
    const sunPos = isNight ? new THREE.Vector3(-80, 60, -40) : new THREE.Vector3(220, 380, 140);
    this.scene.add(new THREE.HemisphereLight(hemiTop, hemiBottom, hemiIntensity));
    const sun = new THREE.DirectionalLight(sunColor, sunIntensity);
    sun.position.copy(sunPos);
    this.sun = sun;
    this.sunOffset.copy(sunPos);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 650;
    sun.shadow.camera.left = -220;
    sun.shadow.camera.right = 220;
    sun.shadow.camera.top = 220;
    sun.shadow.camera.bottom = -220;
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 3;
    sun.shadow.camera.updateProjectionMatrix();
    sun.target.position.set(0, 0, 0);
    this.scene.add(sun, sun.target);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), this.mats.ground);
    ground.receiveShadow = true;
    ground.position.y = -0.08;
    ground.rotation.x = -Math.PI / 2;
    ground.renderOrder = 0;
    this.surface.add(ground);
    // Luz baseada em imagem: ambiente gerado do gradiente céu/solo.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(isNight ? 0x1c2738 : 0x9fc8ee);
    const envGround = new THREE.Mesh(
      new THREE.PlaneGeometry(50, 50),
      new THREE.MeshBasicMaterial({ color: isNight ? 0x141a22 : 0x7fae62 }),
    );
    envGround.rotation.x = -Math.PI / 2; envGround.position.y = -4;
    envScene.add(envGround);
    this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    this.scene.environmentIntensity = isNight ? 0.35 : 0.75;
    pmrem.dispose();
    // Clipmaps de geometria: anéis de terreno com detalhe decrescente ao redor do carro.
    for (const [inner, outer, repeat] of [[60, 260, 26], [260, 700, 40], [700, 1800, 60]] as const) {
      const tex = groundTexture(maxAniso);
      tex.repeat.set(repeat, repeat);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(inner, outer, 48, 1),
        new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -0.12;
      ring.receiveShadow = true;
      this.clipmaps.push(ring);
      this.surface.add(ring);
    }
    this.scene.add(this.fx);
    this.car = buildCar();
    this.cockpit = buildCockpit();
    this.camera.add(this.cockpit);
    this.scene.add(this.car.group);
    this.initialTileTimer = setTimeout(() => {
      if (!this.disposed && !this.tiles.size) this.onStatus("error");
    }, 12000);

    // Só constrói o que fica a até ~400 m da rota.
    for (let d = 0; d <= path.length; d += 100) {
      const [x, z] = this.world(path.at(d));
      const cx = Math.floor(x / 200);
      const cz = Math.floor(z / 200);
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) this.corridor.add(`${cx + i},${cz + j}`);
    }
    for (const inc of route.incidents) {
      const [x, z] = this.world([inc.lng, inc.lat]);
      const sprite = pinSprite("!", "#ffb020", "#241a00");
      this.pins.push({ sprite, x, z });
      this.dynamic.add(sprite);
    }
    const [dx, dz] = this.world(route.coords[route.coords.length - 1]);
    const dest = pinSprite("●", "#ef4444", "#ffffff");
    this.pins.push({ sprite: dest, x: dx, z: dz });
    this.dynamic.add(dest);

    canvas.addEventListener("pointerdown", this.down);
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    window.addEventListener("pointermove", this.move);
    window.addEventListener("pointerup", this.up);
    window.addEventListener("pointercancel", this.up);
  }

  private down = (e: PointerEvent) => {
    this.dragX = e.clientX;
  };
  private move = (e: PointerEvent) => {
    if (this.dragX === null) return;
    this.yawGoal = Math.max(-2.8, Math.min(2.8, this.yawGoal + (e.clientX - this.dragX) * 0.006));
    this.dragX = e.clientX;
  };
  private up = () => {
    this.dragX = null;
  };
  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.onStatus("error");
  };
  private onContextRestored = () => {
    this.contextLost = false;
    this.dirty = true;
    if (this.tiles.size) this.onStatus("ready");
  };

  private world([lng, lat]: LngLat): P2 {
    return [lng * this.kx, -lat * KY];
  }

  resize(w: number, h: number) {
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 64 : 52;
    // Sobe o carro na tela para o painel inferior não cobri-lo.
    const lift = w < 640 ? 0.1 : h < 560 ? 0.08 : 0.04;
    this.camera.setViewOffset(w, h, 0, h * lift, w, h);
  }

  /* ------------------------------ Blocos do mapa ----------------------------- */

  private async ensureTiles(carX: number, carZ: number, lngLat: LngLat) {
    const n = 2 ** Z;
    const size = (360 / n) * this.kx;
    const fx = ((lngLat[0] + 180) / 360) * n;
    const latR = (lngLat[1] * Math.PI) / 180;
    const fy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
    const reach = 850 / size;
    const yMin = Math.max(0, Math.floor(fy - reach));
    const yMax = Math.min(n - 1, Math.floor(fy + reach));
    for (let x = Math.floor(fx - reach); x <= Math.floor(fx + reach); x++) {
      const wx = ((x % n) + n) % n;
      for (let y = yMin; y <= yMax; y++) void this.load(wx, y);
    }
    for (const [key, tile] of this.tiles) {
      const cx = tile.ox + size / 2 - carX;
      const cz = tile.oz + size / 2 - carZ;
      if (Math.max(Math.abs(cx), Math.abs(cz)) > size * 1.6) this.drop(key, tile);
    }
  }

  retryTiles(pose: LngLat) {
    this.failedUntil = 0;
    const [x, z] = this.world(pose);
    void this.ensureTiles(x, z, pose);
    this.onStatus("loading");
  }

  private drop(key: string, tile: Tile) {
    this.surface.remove(tile.group);
    tile.group.traverse((o) => {
      // InstancedMesh herda de Mesh: não descartar geometrias compartilhadas LAMP_*/TREE_*.
      if (o instanceof THREE.InstancedMesh) {
        o.dispose();
      } else if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
      } else if (o instanceof THREE.Sprite) {
        o.material.map?.dispose();
        o.material.dispose();
      }
    });
    this.tiles.delete(key);
  }

  private async load(x: number, y: number) {
    const key = `${x}/${y}`;
    if (this.tiles.has(key) || this.pending.has(key) || performance.now() < this.failedUntil) return;
    this.pending.add(key);
    try {
      let data = this.raw.get(key);
      if (!data) {
        if (!this.template) {
          if (!this.tileJsonPromise) {
            this.tileJsonPromise = fetch(TILEJSON).then(async (res) => {
              if (!res.ok) throw new Error("tilejson");
              return ((await res.json()) as { tiles: string[] }).tiles[0];
            });
          }
          try {
            this.template = await this.tileJsonPromise;
          } catch (err) {
            this.tileJsonPromise = null;
            throw err;
          }
        }
        const url = this.template.replace("{z}", String(Z)).replace("{x}", String(x)).replace("{y}", String(y));
        const res = await fetch(url);
        if (!res.ok && res.status !== 404 && res.status !== 204) throw new Error("tile");
        data = res.ok ? await res.arrayBuffer() : new ArrayBuffer(0);
        this.raw.set(key, data);
        if (this.raw.size > 30) this.raw.delete(this.raw.keys().next().value as string);
      }
      if (!data.byteLength || this.disposed) {
        this.pending.delete(key);
        if (!this.pending.size && !this.queue.length && !this.tiles.size) this.onStatus("ready");
        return;
      }
      this.queue.push({ key, x, y, data });
    } catch {
      this.pending.delete(key);
      this.failedUntil = performance.now() + 4000;
      if (!this.tiles.size && !this.pending.size) this.onStatus("error");
    }
  }

  private inCorridor(x: number, z: number) {
    return this.corridor.has(`${Math.floor(x / 200)},${Math.floor(z / 200)}`);
  }

  private build({ key, x, y, data }: { key: string; x: number; y: number; data: ArrayBuffer }) {
    if (!data.byteLength) return;
    const n = 2 ** Z;
    const lng0 = (x / n) * 360 - 180;
    const latOf = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
    const lat0 = latOf(y);
    const ox = lng0 * this.kx;
    const oz = -lat0 * KY;
    const sx = ((360 / n) * this.kx) / 4096;
    const sz = ((lat0 - latOf(y + 1)) * KY) / 4096;
    const group = new THREE.Group();
    const tile: Tile = { key, group, ox, oz, segs: new Map(), labels: [] };
    const vt = new VectorTile(new PbfReader(new Uint8Array(data)));
    const near = (px: number, pz: number) => this.inCorridor(ox + px, oz + pz);
    const L = (name: string): VectorTileLayer | null => vt.layers[name] ?? null;

    this.buildAreas(group, L("landcover"), L("landuse"), L("park"), L("water"), sx, sz);
    this.buildBuildings(group, L("building"), sx, sz, near);
    this.buildRoads(tile, L("transportation"), sx, sz, near);
    this.buildNames(tile, L("transportation_name"), sx, sz, near);

    this.surface.add(group);
    this.tiles.set(key, tile);
    if (this.initialTileTimer) clearTimeout(this.initialTileTimer);
    this.initialTileTimer = null;
    this.dirty = true;
    this.onStatus("ready");
  }

  private add(group: THREE.Group, buf: Buf, material: THREE.Material, order: number) {
    const g = buf.geometry();
    if (!g) return;
    const mesh = new THREE.Mesh(g, material);
    const building = material === this.mats.wall || material === this.mats.roof;
    mesh.castShadow = building;
    mesh.receiveShadow = building || material === this.mats.ground;
    mesh.renderOrder = order;
    group.add(mesh);
  }

  private buildAreas(
    group: THREE.Group,
    landcover: VectorTileLayer | null,
    landuse: VectorTileLayer | null,
    park: VectorTileLayer | null,
    water: VectorTileLayer | null,
    sx: number,
    sz: number,
  ) {
    const green = new Buf();
    const wood = new Buf();
    const wet = new Buf();
    const fill = (layer: VectorTileLayer | null, pick: (cls: string) => Buf | null) => {
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type !== 3) continue;
        const buf = pick(String(f.properties.class ?? ""));
        if (!buf) continue;
        for (const poly of classifyRings(f.loadGeometry())) {
          const rings = poly.map((r) => r.slice(0, -1).map((p) => new THREE.Vector2(p.x * sx, p.y * sz)));
          if (rings[0].length < 3) continue;
          const base = buf.n;
          for (const r of rings) for (const p of r) buf.v(p.x, 0, p.y);
          for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) buf.idx.push(base + a, base + b, base + c);
        }
      }
    };
    fill(landcover, (c) => (c === "wood" ? wood : c === "grass" || c === "farmland" || c === "wetland" ? green : null));
    fill(landuse, (c) => (["cemetery", "pitch", "playground", "stadium"].includes(c) ? green : null));
    fill(park, () => green);
    fill(water, () => wet);
    this.add(group, green, this.mats.green, 1);
    this.add(group, wood, this.mats.wood, 2);
    this.add(group, wet, this.mats.water, 3);
  }

  private buildBuildings(
    group: THREE.Group,
    layer: VectorTileLayer | null,
    sx: number,
    sz: number,
    near: (x: number, z: number) => boolean,
  ) {
    if (!layer) return;
    const walls = new Buf();
    const roofs = new Buf();
    // Fachadas claras e variadas (areia, salmão, azul-vidro, menta), como
    // os prédios de uma cidade brasileira em dia de sol.
    const tints = [
      [0.96, 0.88, 0.72],
      [0.98, 0.78, 0.66],
      [0.72, 0.84, 0.96],
      [0.76, 0.92, 0.82],
      [0.99, 0.93, 0.82],
      [0.88, 0.80, 0.96],
      [0.98, 0.84, 0.58],
      [0.82, 0.90, 0.98],
    ];
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (f.type !== 3 || f.properties.hide_3d) continue;
      const top = Math.max(3.2, Number(f.properties.render_height) || 4);
      const bottom = Number(f.properties.render_min_height) || 0;
      if (bottom >= top) continue;
      for (const poly of classifyRings(f.loadGeometry())) {
        const c = poly[0][0];
        // Quem ficou fora do bloco pertence ao vizinho; evita prédios duplicados.
        if (c.x < 0 || c.y < 0 || c.x > 4096 || c.y > 4096) continue;
        const px = c.x * sx;
        const pz = c.y * sz;
        if (!near(px, pz)) continue;
        // WFC: a cor colapsa respeitando os vizinhos da grade (sem repetir ao lado).
        const cellX = Math.floor(px / 60), cellZ = Math.floor(pz / 60);
        const banned = new Set([
          Math.floor(hash(cellX - 1, cellZ) * tints.length),
          Math.floor(hash(cellX, cellZ - 1) * tints.length),
        ]);
        let pick = Math.floor(hash(px, pz) * tints.length);
        for (let k = 0; k < tints.length && banned.has(pick); k++) pick = (pick + 1) % tints.length;
        const [r, g, b] = tints[pick];
        const jitterU = Math.floor(hash(pz, px) * 16) / 16;
        const jitterV = Math.floor(hash(px + 3, pz) * 16) / 16;
        const rings = poly.map((ring) => ring.slice(0, -1).map((p) => new THREE.Vector2(p.x * sx, p.y * sz)));
        if (rings[0].length < 3) continue;
        for (const ring of rings) {
          let u = 0;
          for (let k = 0; k < ring.length; k++) {
            const a = ring[k];
            const d = ring[(k + 1) % ring.length];
            const len = a.distanceTo(d);
            if (len < 0.2) continue;
            // Anéis externos chegam em sentido horário na tela: normal = (dz, -dx).
            const nx = (d.y - a.y) / len;
            const nz = -(d.x - a.x) / len;
            // Janelas inteiras por parede, com ~3 m cada.
            const bays = Math.max(1, Math.round(len / 3)) / 16;
            const base = walls.v(a.x, bottom, a.y);
            walls.v(d.x, bottom, d.y);
            walls.v(d.x, top, d.y);
            walls.v(a.x, top, a.y);
            const v0 = bottom / 51.2 + jitterV;
            const v1 = v0 + Math.max(1, Math.round((top - bottom) / 3.2)) / 16;
            walls.uv.push(u + jitterU, v0, u + jitterU + bays, v0, u + jitterU + bays, v1, u + jitterU, v1);
            for (let q = 0; q < 4; q++) {
              const shade = q < 2 && bottom === 0 ? 0.62 : 1;
              walls.col.push(r * shade, g * shade, b * shade);
              walls.nor.push(nx, 0, nz);
            }
            walls.quad(base, base + 1, base + 2, base + 3);
            u += bays;
          }
        }
        const base = roofs.n;
        for (const ring of rings)
          for (const p of ring) {
            roofs.v(p.x, top, p.y);
            roofs.col.push(r * 1.12, g * 1.12, b * 1.12);
            roofs.nor.push(0, 1, 0);
          }
        for (const [a, d, e] of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) roofs.idx.push(base + a, base + d, base + e);
      }
    }
    this.add(group, walls, this.mats.wall, 20);
    this.add(group, roofs, this.mats.roof, 20);
  }

  private buildRoads(
    tile: Tile,
    layer: VectorTileLayer | null,
    sx: number,
    sz: number,
    near: (x: number, z: number) => boolean,
  ) {
    if (!layer) return;
    type Road = { line: Line; w: number; cls: string; oneway: boolean; bridge: boolean; h: number };
    const roads: Road[] = [];
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const cls = String(f.properties.class ?? "").replace("_construction", "");
      if (f.type !== 2 || !(cls in WIDTH) || f.properties.brunnel === "tunnel" || f.properties.brunnel === "ford") continue;
      if (cls === "path" && ["steps", "platform", "corridor"].includes(String(f.properties.subclass))) continue;
      const oneway = Number(f.properties.oneway) === 1 || Number(f.properties.oneway) === -1;
      let w = WIDTH[cls][oneway ? 0 : 1];
      if (Number(f.properties.ramp) === 1) w = 5.4;
      const bridge = f.properties.brunnel === "bridge";
      const h = bridge ? Math.min(4, Math.max(1, Number(f.properties.layer) || 1)) * 6 : 0;
      for (const part of f.loadGeometry()) {
        const pts: P2[] = [];
        for (const p of part) {
          const q: P2 = [p.x * sx, p.y * sz];
          const last = pts[pts.length - 1];
          if (!last || Math.hypot(last[0] - q[0], last[1] - q[1]) > 0.4) pts.push(q);
        }
        if (pts.length < 2 || !pts.some(([a, b]) => near(a, b))) continue;
        roads.push({ line: new Line(pts), w, cls, oneway, bridge, h });
      }
    }

    // Cruzamentos: vértices compartilhados com grau 3 ou mais.
    const key = (p: P2) => `${Math.round(p[0])},${Math.round(p[1])}`;
    const nodes = new Map<string, { degree: number; w: number; w2: number }>();
    const bridgeEnds = new Map<string, number>();
    for (const r of roads) {
      const { pts } = r.line;
      if (r.bridge) for (const p of [pts[0], pts[pts.length - 1]]) bridgeEnds.set(key(p), (bridgeEnds.get(key(p)) ?? 0) + 1);
      if (r.bridge || r.cls === "path" || r.cls === "service" || r.cls === "track") continue;
      pts.forEach((p, i) => {
        const k = key(p);
        const node = nodes.get(k) ?? { degree: 0, w: 0, w2: 0 };
        node.degree += i === 0 || i === pts.length - 1 ? 1 : 2;
        if (r.w >= node.w) {
          node.w2 = node.w;
          node.w = r.w;
        } else node.w2 = Math.max(node.w2, r.w);
        nodes.set(k, node);
      });
    }

    const casing = new Buf();
    const paths = new Buf();
    const small = new Buf();
    const asphalt = new Buf();
    const big = new Buf();
    const white = new Buf();
    const yellow = new Buf();
    const deck = new Buf();
    const deckSide = new Buf();
    const deckLine = new Buf();
    const lamps: { x: number; z: number; a: number; h: number }[] = [];

    for (const r of roads) {
      const { line, w, cls } = r;
      const { pts } = line;
      let heights: number[] | null = null;
      let shape = pts;
      if (r.bridge) {
        // Rampas só nas pontas que não continuam em outra ponte ou no bloco vizinho.
        const edge = (p: P2) => p[0] < 8 || p[1] < 8 || p[0] > 4088 * sx || p[1] > 4088 * sz;
        const joined = (p: P2) => (bridgeEnds.get(key(p)) ?? 0) > 1 || edge(p);
        const ramp = Math.min(70, line.len / 2);
        const startFlat = joined(pts[0]);
        const endFlat = joined(pts[pts.length - 1]);
        const steps = Math.max(2, Math.ceil(line.len / 8));
        shape = [];
        heights = [];
        const ease = (v: number) => v * v * (3 - 2 * v);
        for (let i = 0; i <= steps; i++) {
          const s = (line.len * i) / steps;
          const q = line.at(s);
          shape.push([q.x, q.z]);
          const up = startFlat ? 1 : ease(Math.min(1, s / ramp));
          const down = endFlat ? 1 : ease(Math.min(1, (line.len - s) / ramp));
          heights.push(r.h * Math.min(up, down));
        }
        ribbon(deck, shape, w / 2 + 0.6, heights);
        for (const side of [-1, 1]) {
          for (let i = 0; i < shape.length; i++) {
            const a = shape[Math.max(0, i - 1)];
            const b = shape[Math.min(shape.length - 1, i + 1)];
            const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            const nx = (-(b[1] - a[1]) / l) * side * (w / 2 + 0.6);
            const nz = ((b[0] - a[0]) / l) * side * (w / 2 + 0.6);
            const top = deckSide.v(shape[i][0] + nx, heights[i] + 0.9, shape[i][1] + nz);
            deckSide.v(shape[i][0] + nx, Math.max(0, heights[i] - 1), shape[i][1] + nz);
            if (i) deckSide.quad(top - 2, top - 1, top + 1, top);
          }
        }
        for (let s = 18; s < line.len - 10; s += 32) {
          const q = line.at(s);
          const h = heights[Math.round((s / line.len) * steps)] - 0.6;
          if (h > 3) box(deckSide, q.x, q.z, 0, h, 0.9, Math.min(2.4, w / 4), q.tx, q.tz);
        }
      } else if (cls === "path" || cls === "track") {
        ribbon(paths, pts, w / 2);
        continue;
      } else {
        const highway = cls === "motorway" || cls === "trunk";
        const target = cls === "service" ? small : highway ? big : asphalt;
        ribbon(target, pts, w / 2, 0, { s: 0, scale: 5 });
        for (const p of [pts[0], pts[pts.length - 1]]) disc(target, p[0], p[1], w / 2);
        if (cls !== "service" && !highway) {
          ribbon(casing, pts, w / 2 + 2.1);
          for (const p of [pts[0], pts[pts.length - 1]]) disc(casing, p[0], p[1], w / 2 + 2.1);
        }
      }

      // Índice espacial para altura, largura e mão de direção.
      for (let i = 1; i < shape.length; i++) {
        const [ax, az] = shape[i - 1];
        const [bx, bz] = shape[i];
        const seg: Seg = {
          ax: ax + tile.ox,
          az: az + tile.oz,
          bx: bx + tile.ox,
          bz: bz + tile.oz,
          w,
          oneway: r.oneway,
          bridge: r.bridge,
          ha: heights?.[i - 1] ?? 0,
          hb: heights?.[i] ?? 0,
        };
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-3) continue;
        const cells = new Set<string>();
        for (let s = 0; s <= len; s += CELL / 3) cells.add(cellKey(seg.ax + ((bx - ax) * s) / len, seg.az + ((bz - az) * s) / len));
        cells.add(cellKey(seg.bx, seg.bz));
        for (const c of cells) {
          const list = tile.segs.get(c);
          if (list) list.push(seg);
          else tile.segs.set(c, [seg]);
        }
      }

      if (cls === "service" || cls === "busway") continue;

      // Lacunas da sinalização nos cruzamentos.
      const gaps: [number, number][] = [];
      if (!r.bridge) {
        pts.forEach((p, i) => {
          const node = nodes.get(key(p));
          if (!node || node.degree < 3) return;
          const other = node.w === w ? node.w2 || w : node.w;
          const reach = other / 2 + 1.2;
          const s = line.cum[i];
          const walk = cls !== "motorway" && cls !== "trunk" && w >= 6;
          gaps.push([s - reach - (walk ? 5 : 2), s + reach + (walk ? 5 : 2)]);
          if (!walk) return;
          for (const dir of [-1, 1]) {
            const c = s + dir * (reach + 2);
            if (c < 3 || c > line.len - 3) continue;
            const crowded = pts.some((o, j) => j !== i && (nodes.get(key(o))?.degree ?? 0) >= 3 && Math.abs(line.cum[j] - c) < other / 2 + 5);
            if (crowded) continue;
            const q = line.at(c);
            const bars = Math.floor((w - 0.8) / 1.1);
            for (let b = 0; b < bars; b++) {
              const off = (b - (bars - 1) / 2) * 1.1;
              const mx = q.x - q.tz * off;
              const mz = q.z + q.tx * off;
              ribbon(white, [[mx - q.tx * 1.4, mz - q.tz * 1.4], [mx + q.tx * 1.4, mz + q.tz * 1.4]], 0.28);
            }
          }
        });
      }
      const free = (s: number) => !gaps.some(([a, b]) => s > a && s < b);
      const heightAt = (s: number) => {
        if (!heights) return 0;
        const f = (s / line.len) * (heights.length - 1);
        const i = Math.min(heights.length - 2, Math.floor(f));
        return heights[i] + (heights[i + 1] - heights[i]) * (f - i) + 0.06;
      };
      const stroke = (buf: Buf, off: number, half: number, dash: number, gap: number) => {
        for (let s = 1; s < line.len - 1; s += dash + gap) {
          const e = Math.min(line.len, s + dash);
          if (!free(s) || !free(e)) continue;
          const a = line.at(s);
          const b = line.at(e);
          ribbon(
            r.bridge ? deckLine : buf,
            [[a.x - a.tz * off, a.z + a.tx * off], [b.x - b.tz * off, b.z + b.tx * off]],
            half,
            [heightAt(s), heightAt(e)],
          );
        }
      };
      if (r.oneway) {
        const lanes = Math.max(1, Math.round(w / 3.4));
        for (let k = 1; k < lanes; k++) stroke(white, (k / lanes - 0.5) * w, 0.09, 3, 5);
      } else if (w >= 7) {
        // Brasil: divisão de fluxos opostos em amarelo.
        stroke(yellow, w >= 10 ? 0.18 : 0, 0.08, 4, w >= 10 ? 0.01 : 4);
        if (w >= 10) {
          stroke(yellow, -0.18, 0.08, 4, 0.01);
          stroke(white, w / 4, 0.08, 3, 5);
          stroke(white, -w / 4, 0.08, 3, 5);
        }
      }
      if (cls === "motorway" || cls === "trunk") {
        stroke(white, w / 2 - 0.5, 0.08, 6, 0.01);
        stroke(white, -w / 2 + 0.5, 0.08, 6, 0.01);
      }
      if (["trunk", "primary", "secondary", "tertiary", "motorway"].includes(cls)) {
        for (let s = 14; s < line.len - 6; s += 36) {
          if (!free(s) || lamps.length > 900) continue;
          const q = line.at(s);
          const off = w / 2 + 1.1;
          if (near(q.x, q.z)) lamps.push({ x: q.x - q.tz * off, z: q.z + q.tx * off, a: Math.atan2(q.tz, -q.tx), h: heightAt(s) });
        }
      }
    }

    const g = tile.group;
    this.add(g, paths, this.mats.path, 4);
    this.add(g, casing, this.mats.sidewalk, 5);
    this.add(g, small, this.mats.service, 6);
    this.add(g, asphalt, this.mats.road, 7);
    this.add(g, big, this.mats.bigRoad, 8);
    this.add(g, white, this.mats.white, 9);
    this.add(g, yellow, this.mats.yellow, 9);
    this.add(g, deck, this.mats.deck, 21);
    this.add(g, deckSide, this.mats.deckSide, 21);
    this.add(g, deckLine, this.mats.deckLine, 22);

    if (lamps.length) {
      const pole = new THREE.InstancedMesh(LAMP_POLE, this.mats.pole, lamps.length);
      const head = new THREE.InstancedMesh(LAMP_HEAD, this.mats.lamp, lamps.length);
      const m = new THREE.Matrix4();
      lamps.forEach((l, i) => {
        m.makeRotationY(l.a);
        m.setPosition(l.x, l.h, l.z);
        pole.setMatrixAt(i, m);
        head.setMatrixAt(i, m);
      });
      pole.renderOrder = head.renderOrder = 20;
      pole.frustumCulled = head.frustumCulled = false;
      g.add(pole, head);
    }
    this.plantTrees(tile, sx, sz, near);
  }

  /** Vegetação ilustrativa, só dentro de áreas verdes mapeadas. */
  private plantTrees(tile: Tile, sx: number, sz: number, near: (x: number, z: number) => boolean) {
    const spots: [number, number, number][] = [];
    const greens = tile.group.children.filter(
      (o): o is THREE.Mesh => o instanceof THREE.Mesh && (o.material === this.mats.green || o.material === this.mats.wood),
    );
    for (const mesh of greens) {
      const pos = mesh.geometry.getAttribute("position");
      const idx = mesh.geometry.getIndex();
      if (!idx) continue;
      const density = mesh.material === this.mats.wood ? 1 / 170 : 1 / 420;
      for (let i = 0; i < idx.count && spots.length < 1400; i += 3) {
        const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
        const ax = pos.getX(a);
        const az = pos.getZ(a);
        const ux = pos.getX(b) - ax;
        const uz = pos.getZ(b) - az;
        const vx = pos.getX(c) - ax;
        const vz = pos.getZ(c) - az;
        const area = Math.abs(ux * vz - uz * vx) / 2;
        const count = Math.min(900, area * density + hash(ax, az));
        for (let k = 1; k <= count && spots.length < 1400; k++) {
          let r1 = hash(ax + k * 1.7, az);
          let r2 = hash(az + k * 2.3, ax);
          if (r1 + r2 > 1) {
            r1 = 1 - r1;
            r2 = 1 - r2;
          }
          const x = ax + ux * r1 + vx * r2;
          const z = az + uz * r1 + vz * r2;
          if (x < 0 || z < 0 || x > 4096 * sx || z > 4096 * sz || !near(x, z)) continue;
          const hit = this.nearest(tile.ox + x, tile.oz + z, null, null, [tile], 11);
          if (hit) continue;
          spots.push([x, z, 0.7 + hash(x, z) * 0.8]);
        }
      }
    }
    if (!spots.length) return;
    const trunk = new THREE.InstancedMesh(TREE_TRUNK, this.mats.trunk, spots.length);
    const crown = new THREE.InstancedMesh(TREE_CROWN, this.mats.leaf, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    spots.forEach(([x, z, s], i) => {
      m.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, s, s));
      trunk.setMatrixAt(i, m);
      crown.setMatrixAt(i, m);
    });
    trunk.renderOrder = crown.renderOrder = 20;
    trunk.frustumCulled = crown.frustumCulled = false;
    tile.group.add(trunk, crown);
  }

  private buildNames(
    tile: Tile,
    layer: VectorTileLayer | null,
    sx: number,
    sz: number,
    near: (x: number, z: number) => boolean,
  ) {
    if (!layer) return;
    const used: P2[] = [];
    for (let i = 0; i < layer.length && used.length < 60; i++) {
      const f = layer.feature(i);
      const name = f.properties.name;
      if (f.type !== 2 || typeof name !== "string" || ["path", "track", "service"].includes(String(f.properties.class))) continue;
      const part = f.loadGeometry()[0];
      if (!part || part.length < 2) continue;
      const line = new Line(part.map((p): P2 => [p.x * sx, p.y * sz]));
      if (line.len < 40) continue;
      const p = line.at(line.len / 2);
      if (!near(p.x, p.z) || used.some((u) => Math.hypot(u[0] - p.x, u[1] - p.z) < 60)) continue;
      used.push([p.x, p.z]);
      const sprite = labelSprite(name, "#2a3160", "#e6eaff");
      sprite.position.set(p.x, 7, p.z);
      sprite.visible = false;
      tile.group.add(sprite);
      tile.labels.push(sprite);
    }
  }

  /** Via mais próxima, opcionalmente alinhada ao rumo e do mesmo tipo (ponte ou solo). */
  private nearest(
    x: number,
    z: number,
    dir: P2 | null,
    bridge: boolean | null,
    tiles: Iterable<Tile> = this.tiles.values(),
    max = 16,
  ): { w: number; oneway: boolean; h: number } | null {
    let best: { w: number; oneway: boolean; h: number } | null = null;
    let bestCost = Infinity;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (const tile of tiles) {
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
          const list = tile.segs.get(`${cx + i},${cz + j}`);
          if (!list) continue;
          for (const s of list) {
            const dx = s.bx - s.ax;
            const dz = s.bz - s.az;
            const l2 = dx * dx + dz * dz || 1;
            const f = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
            const d = Math.hypot(s.ax + dx * f - x, s.az + dz * f - z);
            if (d > max) continue;
            let cost = d;
            if (dir) cost += (1 - Math.abs((dir[0] * dx + dir[1] * dz) / Math.sqrt(l2))) * 25;
            if (bridge !== null && s.bridge !== bridge) cost += 12;
            if (cost < bestCost) {
              bestCost = cost;
              best = { w: s.w, oneway: s.oneway, h: s.ha + (s.hb - s.ha) * f };
            }
          }
        }
    }
    return best;
  }

  /* ---------------------------------- Rota ---------------------------------- */

  private rebuildRoute(at: number, next: WorldFrame["next"]) {
    const step = 5;
    const from = Math.max(0, at - 40);
    const to = Math.min(this.path.length, at + 520);
    const count = Math.max(2, Math.ceil((to - from) / step) + 1);
    const base: P2[] = [];
    const dirs: P2[] = [];
    const off: number[] = [];
    const ys: number[] = [];
    const tunnel: boolean[] = [];
    const turnAt = next ? at + next.distance : -1;
    const side = next?.step.dir.includes("right") ? 1 : next?.step.dir.includes("left") ? -1 : 0;
    for (let i = 0; i < count; i++) {
      const d = Math.min(to, from + i * step);
      const p = this.world(this.path.at(d));
      const h = (this.path.headingAt(d, 4) * Math.PI) / 180;
      const dir: P2 = [Math.sin(h), -Math.cos(h)];
      const span = spanAt(this.route.spans, d);
      const road = this.nearest(p[0], p[1], dir, span ? span.bridge : null);
      base.push(p);
      dirs.push(dir);
      tunnel.push(Boolean(span?.tunnel));
      ys.push(span?.tunnel ? 0 : (road?.h ?? 0));
      let o = road && !road.oneway ? road.w / 4 : 0;
      // Faixa de manobra: aproxima a rota do lado da conversão.
      const ahead = turnAt - d;
      if (road && road.oneway && road.w > 6.5 && side && ahead > 0 && ahead < 220) o = side * (road.w / 2 - 1.8);
      off.push(o);
    }
    const smooth = (a: number[], r: number) =>
      a.map((_, i) => {
        let sum = 0;
        let n = 0;
        for (let k = Math.max(0, i - r); k <= Math.min(a.length - 1, i + r); k++) {
          sum += a[k];
          n++;
        }
        return sum / n;
      });
    const o = smooth(off, 4);
    const y = smooth(ys, 1);
    // Origem local mantém a precisão de ponto flutuante em rotas longas.
    this.origin = [base[0][0], base[0][1]];
    const pts = base.map((p, i): P2 => [p[0] - dirs[i][1] * o[i] - this.origin[0], p[1] + dirs[i][0] * o[i] - this.origin[1]]);
    this.samples = { from, pts, ys: y, tunnel };

    for (const child of [...this.dynamic.children]) {
      if (child.userData.route) {
        this.dynamic.remove(child);
        if (child instanceof THREE.Mesh) child.geometry.dispose();
      }
    }
    // Rota bem distinguível: halo luminoso largo embaixo + faixa principal
    // larga (largura de faixa) com chevrons fluindo. Antes era uma fita
    // fina azul translúcida que sumia no asfalto (reclamação do Felipe).
    const glow = new Buf();
    ribbon(glow, pts, 2.45, y.map((v) => v + 0.1));
    this.addRoute(glow, this.mats.routeGlow, 11);
    const buf = new Buf();
    ribbon(buf, pts, 1.7, y.map((v) => v + 0.16), { s: from % 1000, scale: 7 });
    this.addRoute(buf, this.mats.route, 12);

    for (const child of [...this.underground.children]) {
      this.underground.remove(child);
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
    let run: P2[] = [];
    const flush = () => {
      if (run.length > 1) this.buildTunnel(run);
      run = [];
    };
    pts.forEach((p, i) => (tunnel[i] ? run.push(p) : flush()));
    flush();
    this.buildArrow(at, next);
  }

  private addRoute(buf: Buf, mat: THREE.Material, order: number): THREE.Mesh | null {
    const g = buf.geometry();
    if (!g) return null;
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = order;
    mesh.userData.route = true;
    mesh.frustumCulled = false;
    this.dynamic.add(mesh);
    return mesh;
  }

  private buildTunnel(pts: P2[]) {
    const road = new Buf();
    ribbon(road, pts, 5);
    const shell = new Buf();
    const lights = new Buf();
    const arcs = 10;
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / l;
      const nz = (b[0] - a[0]) / l;
      for (let k = 0; k <= arcs; k++) {
        const t = (k / arcs) * Math.PI;
        const r = Math.cos(t) * 6;
        shell.v(p[0] + nx * r, Math.sin(t) * 6.4, p[1] + nz * r);
        const band = i % 2 ? 0.34 : 0.4;
        shell.col.push(band, band * 1.05, band * 1.5);
        if (i && k) {
          const c = shell.n - 1;
          shell.quad(c - arcs - 2, c - arcs - 1, c, c - 1);
        }
      }
      if (i % 3 === 0)
        for (const s of [-1, 1]) {
          const x = p[0] + nx * 3.6 * s;
          const z = p[1] + nz * 3.6 * s;
          const tx = (b[0] - a[0]) / l;
          const tz = (b[1] - a[1]) / l;
          const q = lights.v(x - tx * 1.6, 4.95, z - tz * 1.6);
          lights.v(x + tx * 1.6, 4.95, z + tz * 1.6);
          lights.v(x + tx * 1.6 + nx * 0.3, 4.95, z + tz * 1.6 + nz * 0.3);
          lights.v(x - tx * 1.6 + nx * 0.3, 4.95, z - tz * 1.6 + nz * 0.3);
          lights.quad(q, q + 1, q + 2, q + 3);
        }
    });
    this.add(this.underground, road, this.mats.road, 7);
    this.add(this.underground, shell, this.mats.tunnel, 20);
    this.add(this.underground, lights, this.mats.tunnelLight, 21);
  }

  /** Seta 3D que acompanha a geometria real da manobra. */
  private buildArrow(at: number, next: WorldFrame["next"]) {
    this.arrow = null;
    const access = next?.step.kind === "ramp" || next?.step.kind === "merge" || next?.step.kind === "fork";
    if (!next || !this.samples || next.distance > (access ? 480 : 320) || next.step.kind === "arrive" || next.step.kind === "stop") return;
    const m = at + next.distance;
    const { pts, ys, from } = this.samples;
    if (pts.length < 2) return;
    const line = new Line(pts);
    // As amostras seguem a rota a cada 5 m; a conversão de escala é direta.
    const toLine = (d: number) => {
      const f = Math.max(0, Math.min(pts.length - 1.001, (d - from) / 5));
      const i = Math.floor(f);
      return line.cum[i] + (line.cum[i + 1] - line.cum[i]) * (f - i);
    };
    // Começa sempre à frente do carro, que ainda anda até 15 m antes da próxima reconstrução.
    const s0 = toLine(Math.max(m - (access ? 70 : 24), at + 23));
    const s1 = toLine(m + (access ? 46 : 24));
    if (s1 - s0 < 14) return;
    const shaft: P2[] = [];
    const n = 24;
    for (let i = 0; i <= n; i++) {
      const q = line.at(s0 + ((s1 - s0 - 5) * i) / n);
      shaft.push([q.x, q.z]);
    }
    const h = ys[Math.max(0, Math.min(ys.length - 1, Math.round((m - from) / 5)))] + 1.5;
    const buf = new Buf();
    ribbon(buf, shaft, 1.25, h);
    const topCount = buf.n;
    for (let i = 0; i < topCount; i++) buf.v(buf.pos[i * 3], h - 0.55, buf.pos[i * 3 + 2]);
    for (let i = 0; i < topCount - 2; i += 2) {
      buf.quad(i, i + 2, topCount + i + 2, topCount + i);
      buf.quad(i + 1, topCount + i + 1, topCount + i + 3, i + 3);
    }
    buf.quad(0, topCount, topCount + 1, 1);
    const tip = line.at(s1);
    const neck = shaft[n];
    const tx = tip.tx;
    const tz = tip.tz;
    const head: P2[] = [
      [neck[0] - tz * 3, neck[1] + tx * 3],
      [neck[0] + tx * 6, neck[1] + tz * 6],
      [neck[0] + tz * 3, neck[1] - tx * 3],
    ];
    const t0 = buf.v(head[0][0], h, head[0][1]);
    buf.v(head[1][0], h, head[1][1]);
    buf.v(head[2][0], h, head[2][1]);
    for (const p of head) buf.v(p[0], h - 0.55, p[1]);
    buf.idx.push(t0, t0 + 1, t0 + 2);
    for (let k = 0; k < 3; k++) buf.quad(t0 + k, t0 + ((k + 1) % 3), t0 + 3 + ((k + 1) % 3), t0 + 3 + k);
    this.arrow = this.addRoute(buf, this.mats.arrow, 30);
    this.arrow?.geometry.computeVertexNormals();
  }

  private carAt(at: number): { x: number; y: number; z: number; tx: number; tz: number; tunnel: boolean } | null {
    const s = this.samples;
    if (!s || s.pts.length < 2) return null;
    const f = Math.max(0, Math.min(s.pts.length - 1.001, (at - s.from) / 5));
    const i = Math.floor(f);
    const k = f - i;
    const a = s.pts[i];
    const b = s.pts[i + 1];
    return {
      x: a[0] + (b[0] - a[0]) * k,
      z: a[1] + (b[1] - a[1]) * k,
      y: s.ys[i] + (s.ys[i + 1] - s.ys[i]) * k,
      tx: b[0] - a[0],
      tz: b[1] - a[1],
      tunnel: s.tunnel[i],
    };
  }

  /* --------------------------------- Quadro --------------------------------- */

  render(frame: WorldFrame, dt: number) {
    if (this.disposed || this.contextLost) return;
    const safeDt = Math.min(0.1, Math.max(0, dt));
    const { pose, next } = frame;
    const here = this.world([pose.lng, pose.lat]);
    const now = performance.now();
    if (now - this.lastTileCheck > 400) {
      this.lastTileCheck = now;
      void this.ensureTiles(here[0], here[1], [pose.lng, pose.lat]);
    }
    const job = this.queue.shift();
    if (job) {
      try {
        this.build(job);
      } catch (err) {
        console.error("Bloco 3D inválido", err);
      }
      this.pending.delete(job.key);
    }

    const turnKey = next ? `${next.step.at}|${next.distance < 480}` : "";
    if (this.dirty || Math.abs(pose.at - this.samplesAt) > 15 || turnKey !== this.samplesTurn) {
      this.rebuildRoute(pose.at, next);
      this.samplesAt = pose.at;
      this.samplesTurn = turnKey;
      this.dirty = false;
    }
    const c = this.carAt(pose.at);
    if (!c) return;
    const wx = c.x + this.origin[0];
    const wz = c.z + this.origin[1];

    // Origem flutuante: o carro fica em (0, y, 0) e o mundo se move.
    // Esquema de visão (frustum + distância): bloco fora do campo de visão
    // ou além da névoa nem entra no desenho; detalhe pequeno (árvore, poste,
    // nome de rua) só aparece perto. É o que deixa o 3D fluido no celular.
    const viewHeading = (pose.heading * Math.PI) / 180 + this.yaw;
    const fwdX = Math.sin(viewHeading);
    const fwdZ = -Math.cos(viewHeading);
    const tileSize = (360 / 2 ** Z) * this.kx;
    for (const tile of this.tiles.values()) {
      tile.group.position.set(tile.ox - wx, 0, tile.oz - wz);
      // Ponto do bloco mais perto do carro e cantos para o teste de visão.
      const nearX = Math.max(tile.ox, Math.min(wx, tile.ox + tileSize)) - wx;
      const nearZ = Math.max(tile.oz, Math.min(wz, tile.oz + tileSize)) - wz;
      const nearDist = Math.hypot(nearX, nearZ);
      let anyAhead = false;
      for (const [cx, cz] of [[tile.ox, tile.oz], [tile.ox + tileSize, tile.oz], [tile.ox, tile.oz + tileSize], [tile.ox + tileSize, tile.oz + tileSize]] as const) {
        if ((cx - wx) * fwdX + (cz - wz) * fwdZ > -60) { anyAhead = true; break; }
      }
      tile.group.visible = anyAhead && nearDist < 950;
      if (!tile.group.visible) continue;
      const detail = nearDist < 430;
      for (const child of tile.group.children) {
        if (child instanceof THREE.InstancedMesh) child.visible = detail;
      }
      for (const l of tile.labels) {
        const d = Math.hypot(l.position.x + tile.ox - wx, l.position.z + tile.oz - wz);
        l.visible = detail && d < 190 && d > 26;
        if (l.visible) {
          const k = Math.max(1.5, Math.min(d * 0.015, 4.5));
          l.scale.set(k * (l.userData.ratio as number), k, 1);
        }
      }
    }
    for (const o of this.dynamic.children) if (o.userData.route) o.position.set(-c.x, 0, -c.z);
    this.underground.position.set(-c.x, 0, -c.z);
    if (this.sun) {
      this.sun.position.copy(this.sunOffset);
      this.sun.target.position.set(0, 0, 0);
      this.sun.target.updateMatrixWorld();
    }
    this.surface.visible = !c.tunnel;
    this.underground.visible = c.tunnel;
    (this.scene.fog as THREE.Fog).far = c.tunnel ? 320 : 900;
    (this.scene.fog as THREE.Fog).near = c.tunnel ? 40 : 160;

    this.routeTexture.offset.y = -((now / 650) % 1);
    this.mats.routeGlow.opacity = 0.26 + 0.13 * (0.5 + 0.5 * Math.sin(now / 380));
    for (const p of this.pins) {
      const dx = p.x - wx;
      const dz = p.z - wz;
      const d = Math.hypot(dx, dz);
      p.sprite.visible = d < 900 && !c.tunnel;
      const pulse = 1 + 0.1 * Math.sin(now / 300 + p.x);
      const k = Math.max(4, d * 0.055) * pulse;
      p.sprite.scale.set(k, k, 1);
      p.sprite.position.set(dx, 6 + k / 2 + Math.sin(now / 420 + p.z) * 0.7, dz);
    }
    this.updateSign(next, wx, wz, c.tunnel, now);
    if (this.arrow) {
      this.mats.arrow.emissiveIntensity = 0.55 + 0.4 * (0.5 + 0.5 * Math.sin(now / 200));
      this.arrow.position.y = Math.sin(now / 260) * 0.35;
    }

    const heading = (pose.heading * Math.PI) / 180;
    this.car.group.visible = this.cameraMode === "chase";
    this.cockpit.visible = this.cameraMode === "cockpit";
    this.car.group.position.set(0, c.y, 0);
    // Rotação por quatérnios: guinada + rolagem na curva + arfagem, com slerp suave.
    const yawRate = safeDt > 0 ? (heading - this.prevHeading) / safeDt : 0;
    this.prevHeading = heading;
    const roll = Math.max(-0.06, Math.min(0.06, -yawRate * pose.speed * 0.004));
    const pitch = frame.braking ? 0.018 : pose.speed > 1 ? -0.006 : 0;
    const targetQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, -heading, roll, "YXZ"));
    this.carQuat.slerp(targetQuat, Math.min(1, safeDt * 9));
    this.car.group.quaternion.copy(this.carQuat);
    this.updateSpeedFx(pose.speed, heading, c.y, now, c.tunnel);
    this.car.wheels.forEach((w) => (w.rotation.x -= (pose.speed * safeDt) / 0.34));
    this.car.brake.emissiveIntensity = frame.braking ? 3.4 : 0.9;
    this.car.halo.scale.setScalar(this.cameraMode === "cockpit" ? 0 : 0.62);

    // Câmera dinâmica: sobe e recua perto da manobra para revelar o cruzamento.
    const close = next && next.distance < 130 && next.step.kind !== "arrive" ? 1 - next.distance / 130 : 0;
    const ease = 1 - Math.exp(-safeDt * 1.8);
    this.camHeight += (3.3 + close * 2.4 - this.camHeight) * ease;
    this.camBack += (8.6 + close * 2.2 + Math.min(2.5, pose.speed * 0.09) - this.camBack) * ease;
    if (this.dragX === null) this.yawGoal *= Math.exp(-safeDt * 1.1);
    this.yaw += (this.yawGoal - this.yaw) * (1 - Math.exp(-safeDt * 10));
    const a = heading + this.yaw;
    const fx = Math.sin(a);
    const fz = -Math.cos(a);
    // Câmera com interpolação: segue o carro sem tranco a cada fix de GPS.
    const targetPos = this.cameraMode === "cockpit"
      ? new THREE.Vector3(0, c.y + 1.62, 0)
      : new THREE.Vector3(-fx * this.camBack, c.y + (c.tunnel ? Math.min(4.2, this.camHeight) : this.camHeight), -fz * this.camBack);
    const targetLook = this.cameraMode === "cockpit"
      ? new THREE.Vector3(fx * 36, c.y + 0.48, fz * 36)
      : new THREE.Vector3(fx * 24, c.y + 1.05, fz * 24);
    const k = 1 - Math.exp(-safeDt * 7);
    if (!this.camPos || !this.camLook || this.camPos.distanceTo(targetPos) > 30) {
      this.camPos = targetPos;
      this.camLook = targetLook;
    } else {
      this.camPos.lerp(targetPos, k);
      this.camLook.lerp(targetLook, k);
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.sky.position.copy(this.camera.position);
    this.sky.visible = !c.tunnel;
    this.renderer.render(this.scene, this.camera);
  }

  /** Vórtices, cone de vapor e diamantes de choque adaptados ao carro em velocidade. */
  private updateSpeedFx(speed: number, heading: number, y: number, now: number, tunnel: boolean) {
    if (!this.fx.children.length) {
      const ribbon = (side: number) => {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(0.16, 7, 1, 12),
          new THREE.MeshBasicMaterial({ color: 0xeaf6ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
        );
        m.rotation.x = -Math.PI / 2;
        m.position.set(side * 0.95, 0.55, 4.6);
        m.userData.kind = "vortex";
        return m;
      };
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(1.5, 3.4, 24, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xf4fbff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
      );
      cone.rotation.x = Math.PI / 2;
      cone.position.set(0, 0.65, 2.4);
      cone.userData.kind = "vapor";
      this.fx.add(ribbon(-1), ribbon(1), cone);
      for (let i = 0; i < 5; i++) {
        const d = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.09),
          new THREE.MeshBasicMaterial({ color: 0xffc98a, transparent: true, opacity: 0, depthWrite: false }),
        );
        d.position.set(0.55, 0.32, 2.15 + i * 0.34);
        d.userData.kind = "shock";
        d.userData.i = i;
        this.fx.add(d);
      }
    }
    this.fx.visible = !tunnel && this.cameraMode === "chase";
    this.fx.position.set(0, y, 0);
    this.fx.rotation.y = -heading;
    const fast = Math.max(0, Math.min(1, (speed - 14) / 18));
    for (const o of this.fx.children) {
      const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial;
      if (o.userData.kind === "vortex") {
        mat.opacity = fast * 0.20;
        o.rotation.z = Math.sin(now / 90 + o.position.x) * 0.25;
      } else if (o.userData.kind === "vapor") {
        mat.opacity = Math.max(0, (speed - 26) / 14) * 0.13;
        o.scale.setScalar(1 + Math.sin(now / 160) * 0.05);
      } else if (o.userData.kind === "shock") {
        const pulse = 0.5 + 0.5 * Math.sin(now / 70 - (o.userData.i as number) * 1.4);
        mat.opacity = Math.max(0, (speed - 10) / 20) * 0.5 * pulse;
        o.scale.setScalar(0.7 + pulse * 0.7);
      }
    }
  }

  private updateSign(next: WorldFrame["next"], wx: number, wz: number, tunnel: boolean, now = 0) {
    const text = next && next.distance < 340 ? next.step.name || next.step.ref : "";
    if (this.sign && this.sign.text !== text) {
      this.dynamic.remove(this.sign.sprite);
      this.sign.sprite.material.map?.dispose();
      this.sign.sprite.material.dispose();
      this.sign = null;
    }
    if (!text || !next) return;
    if (!this.sign) {
      const sprite = labelSprite(text, "#0b6e58", "#ffffff");
      sprite.renderOrder = 40;
      this.sign = { sprite, text };
      this.dynamic.add(sprite);
    }
    const [x, z] = this.world(this.path.at(next.step.at));
    const d = Math.hypot(x - wx, z - wz);
    const k = Math.max(1.1, Math.min(d * 0.02, 4.2));
    const s = this.sign.sprite;
    s.visible = !tunnel && d > 10;
    const bob = Math.sin(now / 380) * 0.45;
    const pulse = 1 + 0.05 * Math.sin(now / 300);
    s.scale.set(k * pulse * (s.userData.ratio as number), k * pulse, 1);
    s.position.set(x - wx, 6.5 + k + bob, z - wz);
  }

  dispose() {
    this.disposed = true;
    if (this.initialTileTimer) clearTimeout(this.initialTileTimer);
    this.initialTileTimer = null;
    this.canvas.removeEventListener("pointerdown", this.down);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    window.removeEventListener("pointermove", this.move);
    window.removeEventListener("pointerup", this.up);
    window.removeEventListener("pointercancel", this.up);

    for (const [key, tile] of [...this.tiles]) this.drop(key, tile);
    this.queue.length = 0;
    this.raw.clear();
    this.corridor.clear();

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>([this.routeTexture]);

    const collect = (root: THREE.Object3D) => {
      root.traverse((o) => {
        if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) {
          geometries.add(o.geometry);
          const list = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of list) materials.add(m);
        } else if (o instanceof THREE.Sprite) {
          if (o.material.map) textures.add(o.material.map);
          materials.add(o.material);
        }
      });
    };
    collect(this.surface);
    collect(this.underground);
    collect(this.dynamic);
    collect(this.car.group);
    collect(this.sky);

    for (const m of Object.values(this.mats)) materials.add(m);
    if (this.mats.wall.map) textures.add(this.mats.wall.map);
    if (this.mats.wall.emissiveMap) textures.add(this.mats.wall.emissiveMap);
    if (this.mats.road.map) textures.add(this.mats.road.map);

    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
    this.renderer.dispose();
  }
}

/* --------------------------------- Recursos --------------------------------- */

const LAMP_POLE = new THREE.BoxGeometry(0.14, 7.5, 0.14).translate(0, 3.75, 0);
const LAMP_HEAD = new THREE.BoxGeometry(0.3, 0.14, 1.5).translate(0, 7.5, 0.6);
const TREE_TRUNK = new THREE.CylinderGeometry(0.18, 0.26, 2.4, 5).translate(0, 1.2, 0);
const TREE_CROWN = new THREE.IcosahedronGeometry(2.1, 1).translate(0, 4, 0);

function box(buf: Buf, x: number, z: number, y0: number, y1: number, hx: number, hz: number, tx: number, tz: number) {
  const corners = [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
  ].map(([a, b]) => [x + tx * a - tz * b, z + tz * a + tx * b]);
  const base = buf.n;
  for (const [px, pz] of corners) {
    buf.v(px, y0, pz);
    buf.v(px, y1, pz);
  }
  for (let i = 0; i < 4; i++) {
    const a = base + i * 2;
    const b = base + ((i + 1) % 4) * 2;
    buf.quad(a, b, b + 1, a + 1);
  }
}

function createMaterials(route: THREE.Texture, maxAniso = 8) {
  const flat = (color: number) =>
    new THREE.MeshBasicMaterial({ color, depthWrite: false, side: THREE.DoubleSide });
  const { map, glow } = windowTextures(maxAniso);
  const asphalt = asphaltTexture(maxAniso);
  return {
    ground: new THREE.MeshLambertMaterial({ map: groundTexture(maxAniso), side: THREE.DoubleSide }),
    green: flat(C.green),
    wood: flat(C.wood),
    water: flat(C.water),
    path: flat(C.path),
    sidewalk: flat(C.sidewalk),
    service: flat(C.service),
    road: new THREE.MeshBasicMaterial({ color: 0xffffff, map: asphalt, depthWrite: false, side: THREE.DoubleSide }),
    bigRoad: new THREE.MeshBasicMaterial({ color: 0xe5e8ed, map: asphalt, depthWrite: false, side: THREE.DoubleSide }),
    white: flat(C.line),
    yellow: flat(C.yellow),
    deck: new THREE.MeshBasicMaterial({ color: C.bigRoad, side: THREE.DoubleSide }),
    deckSide: new THREE.MeshBasicMaterial({ color: C.deckSide, side: THREE.DoubleSide }),
    deckLine: new THREE.MeshBasicMaterial({ color: C.line, side: THREE.DoubleSide }),
    wall: new THREE.MeshLambertMaterial({
      map,
      emissiveMap: glow,
      emissive: 0xffd9a8,
      emissiveIntensity: 0.45,
      vertexColors: true,
      side: THREE.DoubleSide,
    }),
    roof: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    pole: new THREE.MeshLambertMaterial({ color: 0x8c939d }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xffdfab }),
    trunk: new THREE.MeshLambertMaterial({ color: 0x7a4a2b }),
    leaf: new THREE.MeshLambertMaterial({ color: 0x2e8b3e, flatShading: true }),
    route: new THREE.MeshBasicMaterial({
      map: route,
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
    routeGlow: new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
    arrow: new THREE.MeshLambertMaterial({
      color: 0xffffff,
      emissive: 0xaef6ff,
      emissiveIntensity: 0.4,
      side: THREE.DoubleSide,
      fog: false,
    }),
    tunnel: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    tunnelLight: new THREE.MeshBasicMaterial({ color: 0xffe9c0, side: THREE.DoubleSide }),
  };
}

function groundTexture(maxAniso: number) {
  const [canvas, ctx] = canvas2d(256, 256);
  ctx.fillStyle = "#79a85e";
  ctx.fillRect(0, 0, 256, 256);
  let seed = 991;
  for (let i = 0; i < 9000; i++) {
    seed = (seed * 16807) % 2147483647;
    const x = seed % 256;
    seed = (seed * 16807) % 2147483647;
    const y = seed % 256;
    ctx.fillStyle = i % 4 ? `rgba(46,110,52,${0.05 + (seed % 60) / 400})` : `rgba(190,205,140,${0.05 + (seed % 50) / 500})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Mistura de texturas: manchas de terra seca e areia sobre a grama.
  for (let i = 0; i < 260; i++) {
    seed = (seed * 16807) % 2147483647;
    const x = seed % 256; seed = (seed * 16807) % 2147483647;
    const y = seed % 256; seed = (seed * 16807) % 2147483647;
    ctx.fillStyle = i % 3 ? `rgba(168,140,92,${0.04 + (seed % 40) / 500})` : `rgba(214,196,150,${0.04 + (seed % 40) / 600})`;
    ctx.beginPath(); ctx.ellipse(x, y, 4 + (seed % 18), 3 + (seed % 10), seed % 3, 0, 7); ctx.fill();
  }
  // Erosão hidráulica: canais escavados por fluxo com sedimento nas bordas.
  for (let c = 0; c < 46; c++) {
    seed = (seed * 16807) % 2147483647;
    let x = seed % 256; seed = (seed * 16807) % 2147483647;
    let y = seed % 256;
    for (let step = 0; step < 90; step++) {
      seed = (seed * 16807) % 2147483647;
      x += ((seed % 5) - 2) * 0.9; y += 1.4 + (seed % 3) * 0.5;
      ctx.fillStyle = "rgba(92,72,44,0.20)"; ctx.fillRect(x, y, 1.6, 2.4);
      ctx.fillStyle = "rgba(196,168,116,0.16)"; ctx.fillRect(x - 1.6, y, 1, 2.4); ctx.fillRect(x + 1.8, y, 1, 2.4);
      if (y > 258) break;
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(420, 420);
  texture.anisotropy = maxAniso;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function asphaltTexture(maxAniso: number) {
  const [canvas, ctx] = canvas2d(256, 256);
  ctx.fillStyle = "#4b5053";
  ctx.fillRect(0, 0, 256, 256);
  let seed = 173;
  for (let i = 0; i < 5200; i++) {
    seed = (seed * 16807) % 2147483647;
    const x = seed % 256;
    seed = (seed * 16807) % 2147483647;
    const y = seed % 256;
    const alpha = 0.025 + ((seed % 100) / 100) * 0.075;
    ctx.fillStyle = i % 3 ? `rgba(210,216,225,${alpha})` : `rgba(8,10,14,${alpha * 1.5})`;
    ctx.fillRect(x, y, 1 + (seed % 2), 1 + (seed % 2));
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = maxAniso;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

/** Fachada com 16×16 janelas; o mapa de brilho acende parte delas. */
function windowTextures(maxAniso = 8) {
  const size = 512;
  const cell = size / 16;
  const [a, base] = canvas2d(size, size);
  const [b, glow] = canvas2d(size, size);
  base.fillStyle = "#ffffff";
  base.fillRect(0, 0, size, size);
  glow.fillStyle = "#000000";
  glow.fillRect(0, 0, size, size);
  for (let y = 0; y < 16; y++) {
    // Faixa de laje discreta entre andares, sem linhas fortes.
    base.fillStyle = "rgba(40,44,54,0.09)";
    base.fillRect(0, y * cell, size, 2);
    for (let x = 0; x < 16; x++) {
      const r = hash(x + 1, y * 3 + 2);
      base.fillStyle = "rgba(255,255,255,0.55)";
      base.fillRect(x * cell + 8, y * cell + 9, cell - 16, cell - 14);
      const glassGrad = base.createLinearGradient(x * cell, y * cell, x * cell + cell, y * cell + cell);
      glassGrad.addColorStop(0, r > 0.5 ? "#3d5a6b" : "#54788c");
      glassGrad.addColorStop(0.55, r > 0.5 ? "#6f97ab" : "#8fb4c6");
      glassGrad.addColorStop(1, "#2e4656");
      base.fillStyle = glassGrad;
      base.fillRect(x * cell + 10, y * cell + 11, cell - 20, cell - 18);
      base.fillStyle = "rgba(255,255,255,0.35)";
      base.fillRect(x * cell + cell / 2 - 1, y * cell + 11, 2, cell - 18);
      // Interior mapping: fundo do cômodo com piso, teto e móvel em perspectiva.
      const ix = x * cell + 10, iy = y * cell + 11, iw = cell - 20, ih = cell - 18;
      const depth = 3 + r * 4;
      base.fillStyle = r > 0.5 ? "rgba(38,44,52,0.55)" : "rgba(52,58,64,0.5)";
      base.fillRect(ix + depth, iy + depth * 0.7, iw - depth * 2, ih - depth * 1.4);
      base.strokeStyle = "rgba(20,26,32,0.45)"; base.lineWidth = 1;
      base.beginPath();
      base.moveTo(ix, iy); base.lineTo(ix + depth, iy + depth * 0.7);
      base.moveTo(ix + iw, iy); base.lineTo(ix + iw - depth, iy + depth * 0.7);
      base.moveTo(ix, iy + ih); base.lineTo(ix + depth, iy + ih - depth * 0.7);
      base.moveTo(ix + iw, iy + ih); base.lineTo(ix + iw - depth, iy + ih - depth * 0.7);
      base.stroke();
      if (r > 0.72) { base.fillStyle = "rgba(24,28,34,0.65)"; base.fillRect(ix + iw * 0.55, iy + ih * 0.55, iw * 0.3, ih * 0.32); }
      // Só poucas janelas acesas, em tons quentes e suaves.
      if (r > 0.955) {
        glow.fillStyle = r > 0.985 ? "#e6c799" : "#a68f72";
        glow.fillRect(x * cell + 10, y * cell + 11, cell - 20, cell - 18);
      }
    }
  }
  const wrap = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    return t;
  };
  return { map: wrap(a), glow: wrap(b) };
}

function chevronTexture(maxAniso = 8) {
  const [c, g] = canvas2d(128, 256);
  const grad = g.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, "rgba(2,110,199,0.96)");
  grad.addColorStop(0.5, "rgba(14,165,233,0.98)");
  grad.addColorStop(1, "rgba(6,182,212,0.96)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 256);
  // Bordas luminosas dos dois lados: separa a rota do asfalto de longe.
  g.fillStyle = "rgba(255,255,255,0.98)";
  g.fillRect(0, 0, 7, 256);
  g.fillRect(121, 0, 7, 256);
  // Chevrons brancos apontando para a frente (topo do canvas = sentido da
  // rota); com o offset animado eles fluem na direção da viagem.
  g.strokeStyle = "rgba(255,255,255,0.95)";
  g.lineWidth = 17;
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const cy of [64, 192]) {
    g.beginPath();
    g.moveTo(28, cy + 34);
    g.lineTo(64, cy - 30);
    g.lineTo(100, cy + 34);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

function spriteFrom(c: HTMLCanvasElement): THREE.Sprite {
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, fog: false }));
  s.renderOrder = 35;
  s.userData.ratio = c.width / c.height;
  return s;
}

function labelSprite(text: string, bg: string, fg: string): THREE.Sprite {
  const font = "600 44px 'Overpass Variable', sans-serif";
  const [m, probe] = canvas2d(8, 8);
  void m;
  probe.font = font;
  const label = text.length > 34 ? `${text.slice(0, 33)}…` : text;
  const w = Math.ceil(probe.measureText(label).width) + 52;
  const [c, g] = canvas2d(w, 80);
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(3, 3, w - 6, 74, 14);
  g.fill();
  g.strokeStyle = fg;
  g.globalAlpha = 0.7;
  g.lineWidth = 3;
  g.stroke();
  g.globalAlpha = 1;
  g.fillStyle = fg;
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, w / 2, 45);
  return spriteFrom(c);
}

function pinSprite(symbol: string, bg: string, fg: string): THREE.Sprite {
  const [c, g] = canvas2d(128, 128);
  g.fillStyle = bg;
  g.strokeStyle = "#ffffff";
  g.lineWidth = 6;
  g.beginPath();
  g.arc(64, 50, 40, Math.PI * 0.8, Math.PI * 2.2);
  g.lineTo(64, 122);
  g.closePath();
  g.fill();
  g.stroke();
  g.fillStyle = fg;
  g.font = "800 50px 'Overpass Variable', sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(symbol, 64, 53);
  return spriteFrom(c);
}

/** Céu dinâmico (fim de tarde / noite) com clarão no oeste verdadeiro (-x) fora da noite. */
function buildSky(isNight = false): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uNight: { value: isNight ? 1.0 : 0.0 },
      uSun: { value: new THREE.Vector3(0.45, 0.62, 0.28).normalize() },
    },
    vertexShader: "varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `varying vec3 d;
      uniform float uNight;
      uniform vec3 uSun;
      void main(){
        vec3 n = normalize(d);
        float h = clamp(n.y, -0.05, 1.0);
        float mu = dot(n, uSun);
        // Dispersão de Rayleigh: fase (1+cos^2) e extinção por altura óptica.
        float rayleigh = 0.75 * (1.0 + mu * mu);
        float optical = exp(-max(h, 0.0) * 2.6);
        vec3 beta = vec3(0.10, 0.24, 0.58);
        vec3 sky = vec3(0.30, 0.55, 0.92) * rayleigh * (0.35 + 0.65 * optical)
                 + beta * pow(1.0 - max(h, 0.0), 3.0) * 0.55;
        // Mie: halo ao redor do sol + raios crepusculares (feixes angulares).
        float mie = pow(max(mu, 0.0), 220.0) * 1.6 + pow(max(mu, 0.0), 18.0) * 0.22;
        float azimuth = atan(n.z, n.x);
        float shafts = pow(max(0.0, sin(azimuth * 14.0 + mu * 6.0)), 6.0)
                     * pow(max(mu, 0.0), 5.0) * exp(-max(h, 0.0) * 3.0) * 0.16;
        vec3 day = sky + vec3(1.0, 0.92, 0.78) * mie + vec3(1.0, 0.88, 0.66) * shafts;
        vec3 night = mix(vec3(0.10, 0.13, 0.21), vec3(0.02, 0.04, 0.09), smoothstep(0.0, 0.7, h));
        gl_FragColor = vec4(mix(day, night, uNight), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

/** Hatch compacto de proporções reais, olhando para -z. Sem marca ou emblema. */
function buildCockpit() {
  const group = new THREE.Group();
  const dash = new THREE.MeshStandardMaterial({ color: 0x171d22, roughness: 0.82, metalness: 0.08 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x303a40, roughness: 0.48, metalness: 0.35 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x102b3a, emissive: 0x09202c, emissiveIntensity: 0.55, roughness: 0.28, metalness: 0.25 });
  const screen = new THREE.MeshBasicMaterial({ color: 0x5ec8dc });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x090d10, roughness: 0.72 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  // Painel baixo, para-brisa livre e acabamento discreto de automóvel de passeio.
  box(3.55, 0.42, 0.92, 0, -1.02, -2.05, dash);
  box(3.5, 0.07, 0.9, 0, -0.78, -2.05, trim);
  box(0.78, 0.34, 0.055, 0, -0.83, -1.56, glass);
  box(0.62, 0.025, 0.02, 0, -0.76, -1.525, screen);
  // Quadro de instrumentos e mostradores analógicos estilizados.
  for (const x of [-0.62, 0.62]) {
    const dial = new THREE.Mesh(new THREE.CircleGeometry(0.17, 24), glass);
    dial.position.set(x, -0.79, -1.55);
    group.add(dial);
    const rim = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.195, 24), trim);
    rim.position.set(x, -0.79, -1.535);
    group.add(rim);
  }
  // Volante em primeiro plano, sem cobrir a faixa central da estrada.
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.045, 10, 36), wheelMat);
  wheel.position.set(0, -0.48, -1.45);
  group.add(wheel);
  box(0.19, 0.18, 0.075, 0, -0.48, -1.43, trim);
  const spoke = box(0.055, 0.34, 0.045, 0, -0.48, -1.42, wheelMat);
  spoke.rotation.z = Math.PI;
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 1.55, 8), trim);
    pillar.position.set(side * 1.52, -0.1, -3.1);
    pillar.rotation.z = side * -0.12;
    group.add(pillar);
  }
  return group;
}

function buildCar() {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0x0284c7, roughness: 0.22, metalness: 0.25, clearcoat: 0.85, clearcoatRoughness: 0.18, emissive: 0x082f49, emissiveIntensity: 0.18 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b2536, roughness: 0.08, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x101318, roughness: 0.78 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x343a41, roughness: 0.45, metalness: 0.35 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0x9ba8b2, roughness: 0.25, metalness: 0.8 });
  const brake = new THREE.MeshStandardMaterial({ color: 0xb91124, emissive: 0x740918, emissiveIntensity: 0.48 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff4d5, emissive: 0xffe6a8, emissiveIntensity: 1.15 });

  // Perfil lateral: x do desenho = comprimento (frente positiva), y = altura.
  const extrude = (pts: P2[], width: number, bevel: number, mat: THREE.Material) => {
    const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 });
    g.translate(0, 0, -(width - bevel * 2) / 2);
    g.rotateY(Math.PI / 2);
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 25;
    group.add(mesh);
    return mesh;
  };
  extrude([[-2.02, 0.38], [1.96, 0.38], [2.1, 0.5], [2.08, 0.7], [1.86, 0.86], [1.15, 0.96], [0.35, 1.0], [-1.3, 1.0], [-1.88, 0.98], [-2.06, 0.82], [-2.08, 0.55]], 1.76, 0.26, paint);
  extrude([[-1.92, 0.97], [0.78, 0.98], [0.6, 1.26], [0.28, 1.42], [-1.05, 1.44], [-1.62, 1.3], [-1.9, 1.08]], 1.56, 0.18, glass);
  extrude([[-1.18, 1.41], [0.3, 1.42], [0.14, 1.52], [-1.02, 1.52]], 1.4, 0.12, paint);

  const wheels: THREE.Mesh[] = [];
  const tire = new THREE.CylinderGeometry(0.34, 0.34, 0.25, 24).rotateZ(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(0.205, 0.205, 0.265, 16).rotateZ(Math.PI / 2);
  for (const x of [-0.8, 0.8])
    for (const z of [-1.28, 1.28]) {
      const w = new THREE.Mesh(tire, dark);
      w.position.set(x, 0.34, z);
      w.renderOrder = 25;
      wheels.push(w);
      group.add(w);
      const hub = new THREE.Mesh(rim, chrome);
      hub.position.set(x, 0.34, z);
      group.add(hub);
    }
  const part = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 26;
    group.add(mesh);
  };
  for (const s of [-1, 1]) {
    part(0.46, 0.13, 0.08, s * 0.6, 0.9, 2.04, brake);
    part(0.08, 0.11, 0.34, s * 0.86, 0.9, 1.88, brake);
    part(0.44, 0.11, 0.08, s * 0.6, 0.76, -2.04, lamp);
    part(0.14, 0.18, 0.44, s * 0.88, 1.06, -0.42, paint);
    part(0.42, 0.045, 1.15, s * 0.88, 0.57, 0, trim);
  }
  // Para-choques, grade frontal discreta e molduras laterais.
  part(1.42, 0.16, 0.1, 0, 0.5, -2.05, trim);
  part(0.86, 0.2, 0.045, 0, 0.64, -2.09, dark);
  part(1.42, 0.15, 0.1, 0, 0.5, 2.04, trim);
  part(0.5, 0.16, 0.04, 0, 0.68, 2.08, new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
  part(1.05, 0.045, 0.03, 0, 0.72, -2.11, chrome);
  for (const x of [-0.35, 0.35]) part(0.24, 0.035, 0.04, x, 0.46, -2.1, lamp);

  // Detalhes que tiram o aspecto "caixa": aerofólio, antena tubarão,
  // maçanetas, soleiras, escapamento e barra de luz traseira contínua.
  part(1.3, 0.05, 0.3, 0, 1.46, 1.62, paint);
  for (const s of [-1, 1]) {
    part(0.07, 0.12, 0.18, s * 0.52, 1.38, 1.58, trim);
    part(0.03, 0.035, 0.28, s * 0.9, 0.88, -0.55, chrome);
    part(0.03, 0.035, 0.28, s * 0.9, 0.88, 0.5, chrome);
    part(0.05, 0.1, 1.8, s * 0.89, 0.4, 0, dark);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.16, 14).rotateX(Math.PI / 2), chrome);
    exhaust.position.set(s * 0.55, 0.32, 2.1);
    exhaust.renderOrder = 26;
    group.add(exhaust);
  }
  // Gravata dourada da Chevrolet na tampa e na grade.
  part(0.5, 0.035, 0.03, -0.18, 1.06, 1.98, dark);
  for (const s of [-1, 1]) part(0.22, 0.05, 0.04, s * 0.62, 0.44, 2.07, brake);
  const bowtie = new THREE.MeshStandardMaterial({ color: 0xd4a017, roughness: 0.3, metalness: 0.65 });
  part(0.2, 0.07, 0.03, 0, 0.9, 2.09, bowtie);
  part(0.2, 0.07, 0.03, 0, 0.72, -2.13, bowtie);
  const fin = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.24, 4), paint);
  fin.position.set(0, 1.6, 0.85);
  fin.rotation.y = Math.PI / 4;
  fin.scale.set(0.45, 1, 1.6);
  fin.renderOrder = 26;
  group.add(fin);
  // Raios das rodas.
  for (const x of [-0.94, 0.94])
    for (const z of [-1.28, 1.28])
      for (let i = 0; i < 5; i++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.055), chrome);
        spoke.position.set(x, 0.34, z);
        spoke.rotation.x = (i / 5) * Math.PI * 2;
        spoke.renderOrder = 27;
        group.add(spoke);
      }

  const halo = new THREE.Mesh(
    new THREE.RingGeometry(2.75, 2.98, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: C.route, transparent: true, opacity: 0.14, depthWrite: false }),
  );
  const shade = new THREE.Mesh(
    new THREE.CircleGeometry(2.25, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x152b3a, transparent: true, opacity: 0.13, depthWrite: false }),
  );
  shade.position.y = 0.16;
  halo.position.y = 0.17;
  shade.renderOrder = 13;
  halo.renderOrder = 14;
  group.add(shade, halo);
  return { group, wheels, brake, halo };
}
