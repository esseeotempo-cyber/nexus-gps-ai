export type LngLat = [number, number];

export type ManeuverKind =
  | "depart"
  | "turn"
  | "fork"
  | "ramp"
  | "merge"
  | "roundabout"
  | "roundabout-exit"
  | "uturn"
  | "continue"
  | "ferry"
  | "stop"
  | "arrive";

export type Direction =
  | "straight"
  | "slight-left"
  | "left"
  | "sharp-left"
  | "slight-right"
  | "right"
  | "sharp-right"
  | "uturn";

export type Lane = { dirs: Direction[]; valid: boolean };

export type Step = {
  kind: ManeuverKind;
  dir: Direction;
  name: string;
  ref: string;
  /** Metros desde o início da rota até o ponto da manobra. */
  at: number;
  exit?: number;
  lanes?: Lane[];
};

/** Atributos reais do OpenStreetMap para um trecho da rota. */
export type RoadSpan = {
  from: number;
  to: number;
  limit: number | null;
  speed: number;
  toll: boolean;
  tunnel: boolean;
  bridge: boolean;
  unpaved: boolean;
  lanes: number;
  /** Segundos acumulados no fim do trecho. */
  t: number;
};

export type Curve = {
  at: number;
  end: number;
  side: "left" | "right";
  radius: number;
  angle: number;
  /** Velocidade confortável estimada pela geometria (km/h). */
  advisory: number;
  dangerous: boolean;
};

export type IncidentType = "acidente" | "congestionamento" | "interdicao" | "obra" | "perigo" | "alagamento";

export type Incident = {
  id: string;
  type: IncidentType;
  severity: number;
  description: string;
  address: string;
  lat: number;
  lng: number;
  source: "Comunidade NEXUS" | "TomTom" | "Waze for Cities";
  reportedAt: string | null;
  delayS: number;
  /** Geometria do trecho congestionado, quando fornecida pelo feed ao vivo. */
  path?: LngLat[];
  /** Posição ao longo da rota, quando a consulta foi feita para uma rota. */
  at?: number;
};

export type SpeedCamera = {
  id: string;
  lat: number;
  lng: number;
  name: string;
  maxspeed: string | null;
  at: number;
};

export type TrafficStatus = {
  live: boolean;
  sources: string[];
  failed: string[];
  /** Há alguma fonte de trânsito ao vivo configurada no servidor (TomTom/Waze)? */
  configured?: boolean;
  /** Quando as fontes foram consultadas pela última vez (ISO). */
  updatedAt?: string;
};

export type RouteOption = {
  id: string;
  provider: "OSRM" | "Valhalla";
  via: string;
  coords: LngLat[];
  distance: number;
  /** Tempo sem trânsito. */
  duration: number;
  /** Atraso informado por fontes de trânsito em tempo real. */
  delay: number;
  steps: Step[];
  spans: RoadSpan[] | null;
  curves: Curve[];
  incidents: Incident[];
  tollKm: number | null;
  unpavedKm: number | null;
  score: number;
  factors: { label: string; value: string; penalty: number }[];
  tags: string[];
};

export type RoutesResponse = { routes: RouteOption[]; traffic: TrafficStatus; warnings: string[] };

export type PlaceHit = {
  id: string;
  name: string;
  detail: string;
  lat: number;
  lng: number;
  category?: string;
};

export type Poi = PlaceHit & { category: PoiCategory; distance: number; at?: number };

export type PoiCategory =
  | "fuel"
  | "restaurant"
  | "cafe"
  | "hotel"
  | "pharmacy"
  | "hospital"
  | "parking"
  | "charging"
  | "repair"
  | "snack"
  | "help"
  | "toilets";

export type StreetPhoto = {
  id: string;
  url: string;
  thumb: string;
  lat: number;
  lng: number;
  heading: number | null;
  takenAt: string | null;
  panorama: boolean;
  provider: string;
  license: string;
  link: string;
  distance: number;
};

/** Ajustes que a Muse pode mudar nas configurações do app. */
export type CopilotSettingsPatch = {
  profile?: "equilibrada" | "rapida" | "segura" | "economica";
  avoidTolls?: boolean;
  avoidHighways?: boolean;
  voice?: boolean;
  /** Antecedência absoluta dos avisos (0,7 a 1,6). */
  lead?: number;
  /** Ajuste relativo da antecedência: positivo avisa mais cedo. */
  leadDelta?: number;
  recordDrives?: boolean;
};

/**
 * Controle total do app pela copiloto: cada comando reaproveita uma função
 * real do Navigator (iniciar, paradas, câmera, diálogos, gravação etc.).
 */
export type CopilotControl =
  | { command: "start-navigation"; mode?: "gps" | "simulation" }
  | { command: "select-route"; criterion: "fastest" | "shortest" | "cheapest" | "first" }
  | { command: "add-stop"; place: PlaceHit }
  | { command: "save-route" }
  | { command: "free-drive"; on: boolean }
  | { command: "clear-route" }
  | { command: "swap-origin-destination" }
  | { command: "follow"; on: boolean }
  | { command: "camera"; camera: "chase" | "cockpit" }
  | { command: "street-photos"; on: boolean }
  | { command: "open-dialog"; dialog: "report" | "share" }
  | { command: "trail-recording"; on: boolean }
  | { command: "compass"; on: boolean }
  | { command: "settings"; patch: CopilotSettingsPatch };

export type CopilotAction =
  | { type: "routes"; destination: PlaceHit; result: RoutesResponse; avoidTolls: boolean; avoidHighways: boolean }
  | { type: "pois"; items: Poi[] }
  | { type: "view"; view: "2d" | "physical" | "aerial" | "driver" }
  | { type: "voice"; on: boolean }
  | { type: "stop" }
  | { type: "control"; control: CopilotControl };

export type CopilotReply = { reply: string; actions: CopilotAction[]; tools: string[]; engine: string };
