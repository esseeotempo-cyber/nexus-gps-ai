import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { places } from "@/db/schema";
import { decodePolyline, Path } from "@/lib/geo";
import { fmtDistance, fmtDuration, fmtTime, INCIDENT_LABELS, POI_LABELS } from "@/lib/format";
import type { Profile } from "@/lib/settings";
import type { CopilotAction, CopilotReply, LngLat, PlaceHit, PoiCategory } from "@/lib/types";
import { fetchJson, latSchema, lngSchema } from "./http";
import { findPois, geocode, reverse, weatherAt } from "./places";
import { computeRoutes } from "./routing";
import { bboxOf, boxesAlong, incidentsIn, onRoute } from "./traffic";

export const copilotContextSchema = z.object({
  position: z.tuple([lngSchema, latSchema]),
  positionSource: z.enum(["gps", "simulation", "default", "whatsapp"]),
  avoidTolls: z.boolean(),
  avoidHighways: z.boolean(),
  profile: z.enum(["equilibrada", "rapida", "segura", "economica"]),
  speedKmh: z.number().min(0).max(400).default(0),
  trip: z
    .object({
      destination: z.string().max(200),
      remainingM: z.number().min(0),
      remainingS: z.number().min(0),
      /** Restante da rota em polyline6. */
      ahead: z.string().max(200000),
      curves: z
        .array(
          z.object({
            in: z.number(),
            side: z.enum(["left", "right"]),
            advisory: z.number(),
            dangerous: z.boolean(),
          }),
        )
        .max(40),
    })
    .nullable(),
});
export type CopilotContext = z.infer<typeof copilotContextSchema>;

type Session = {
  ctx: CopilotContext;
  userId: string | null;
  actions: CopilotAction[];
  tools: string[];
};

const sourceNote: Record<CopilotContext["positionSource"], string> = {
  gps: "",
  whatsapp: "",
  simulation: " (posição da simulação)",
  default: " (ponto de partida padrão, sem GPS)",
};

/* ------------------------------- Ferramentas ------------------------------- */

async function resolvePlace(s: Session, text: string): Promise<PlaceHit | null> {
  const wanted = plain(text);
  if (s.userId) {
    const mine = await db.select().from(places).where(eq(places.userId, s.userId));
    const hit =
      mine.find((p) => plain(p.name) === wanted) ??
      mine.find((p) => p.category === wanted) ??
      mine.find((p) => wanted.length > 3 && plain(p.name).includes(wanted));
    if (hit) return { id: hit.id, name: hit.name, detail: hit.address, lat: hit.lat, lng: hit.lng };
  }
  if (["casa", "minha casa", "trabalho", "o trabalho", "meu trabalho"].includes(wanted)) return null;
  return (await geocode(text, s.ctx.position))[0] ?? null;
}

async function planRoute(s: Session, destination: string, avoidTolls?: boolean, avoidHighways?: boolean, known?: PlaceHit): Promise<string> {
  s.tools.push("rotas");
  const place = known ?? (await resolvePlace(s, destination));
  if (!place)
    return /casa|trabalho/.test(plain(destination))
      ? `Você ainda não salvou "${destination}". Cadastre em Lugares e eu traço a rota.`
      : `Não encontrei "${destination}" no OpenStreetMap. Tente incluir a cidade ou o estado.`;
  const tolls = avoidTolls ?? s.ctx.avoidTolls;
  const highways = avoidHighways ?? s.ctx.avoidHighways;
  const result = await computeRoutes({
    points: [s.ctx.position, [place.lng, place.lat]],
    avoidTolls: tolls,
    avoidHighways: highways,
    profile: s.ctx.profile as Profile,
  });
  s.actions.push({ type: "routes", destination: place, result, avoidTolls: tolls, avoidHighways: highways });
  const best = result.routes[0];
  const toll =
    best.tollKm === null ? "não consegui confirmar os pedágios" : best.tollKm > 0 ? "tem pedágio" : "sem pedágio";
  const parts = [
    `Para ${place.name}, recomendo ir por ${best.via || "vias locais"}: ${fmtDistance(best.distance)} em cerca de ${fmtDuration(best.duration + best.delay)}, ${toll}${sourceNote[s.ctx.positionSource]}.`,
  ];
  if (result.routes.length > 1) {
    const alt = result.routes[1];
    parts.push(`Alternativa por ${alt.via || "outro caminho"}: ${fmtDistance(alt.distance)}, ${fmtDuration(alt.duration + alt.delay)}.`);
  }
  if (best.incidents.length) parts.push(`Há ${best.incidents.length} alerta(s) no trajeto recomendado.`);
  if (!result.traffic.live) parts.push("O tempo não considera trânsito ao vivo, porque nenhuma fonte está conectada.");
  parts.push(...result.warnings);
  return parts.join(" ");
}

async function routeIncidents(s: Session): Promise<string> {
  s.tools.push("trânsito");
  const trip = s.ctx.trip;
  const path = trip ? new Path(decodePolyline(trip.ahead)) : null;
  const { items, traffic } = await incidentsIn(path ? boxesAlong(path) : [bboxOf([s.ctx.position], 0.05)]);
  const list = path ? onRoute(items, path) : items;
  const where = trip ? "na sua rota" : "num raio de 5 km";
  const coverage = traffic.live
    ? `Fontes consultadas: ${[...traffic.sources, "comunidade NEXUS"].join(", ")}.`
    : "Só consultei os alertas da comunidade NEXUS: não há fonte de trânsito ao vivo conectada, então pode haver ocorrências que eu não vejo.";
  if (!list.length) return `Nenhum alerta registrado ${where}. ${coverage}`;
  const text = list
    .slice(0, 4)
    .map((i) => {
      const label = INCIDENT_LABELS[i.type].toLowerCase();
      const at = i.at === undefined ? "" : ` a ${fmtDistance(i.at)}`;
      return `${label}${at}${i.address ? ` (${i.address})` : ""}`;
    })
    .join("; ");
  return `${list.length} alerta(s) ${where}: ${text}. ${coverage}`;
}

async function searchPois(s: Session, category: PoiCategory): Promise<string> {
  s.tools.push("lugares");
  const ahead = s.ctx.trip ? decodePolyline(s.ctx.trip.ahead) : undefined;
  const items = await findPois(category, s.ctx.position, ahead);
  const label = POI_LABELS[category].toLowerCase();
  if (!items.length)
    return ahead
      ? `Não há ${label} cadastrados no OpenStreetMap a menos de 900 m da rota nos próximos 60 km.`
      : `Não há ${label} cadastrados no OpenStreetMap a até 8 km daqui.`;
  s.actions.push({ type: "pois", items });
  const [first, second] = items;
  const rel = ahead ? "à frente na rota" : "daqui, em linha reta";
  return `Encontrei ${items.length} ${label}. O mais próximo é ${first.name}, a ${fmtDistance(first.distance)} ${rel}${second ? `; depois, ${second.name}, a ${fmtDistance(second.distance)}` : ""}. Toque no mapa para ver ou adicionar como parada.`;
}

function curvesAhead(s: Session): string {
  s.tools.push("geometria da via");
  if (!s.ctx.trip) return "Preciso de uma rota ativa para analisar as curvas à frente.";
  const next = s.ctx.trip.curves.filter((c) => c.in > 0);
  const risky = next.find((c) => c.dangerous);
  const side = (v: "left" | "right") => (v === "right" ? "direita" : "esquerda");
  if (risky)
    return `Sim. Em ${fmtDistance(risky.in)} há uma curva fechada à ${side(risky.side)}, com velocidade confortável estimada de ${risky.advisory} km/h. A estimativa vem do traçado da via; respeite a sinalização.`;
  if (next[0])
    return `Nenhuma curva crítica nos próximos quilômetros. A mais próxima é à ${side(next[0].side)}, em ${fmtDistance(next[0].in)}, com cerca de ${next[0].advisory} km/h.`;
  return "Não detectei curvas acentuadas no trecho à frente.";
}

function tripStatus(s: Session): string {
  s.tools.push("viagem");
  const t = s.ctx.trip;
  if (!t) return "Não há viagem em andamento. Diga para onde quer ir.";
  const eta = new Date(Date.now() + t.remainingS * 1000);
  return `Faltam ${fmtDistance(t.remainingM)} e cerca de ${fmtDuration(t.remainingS)} até ${t.destination}. Previsão de chegada: daqui a ${fmtDuration(t.remainingS)}${s.ctx.positionSource === "simulation" ? ", nesta simulação" : ` (${fmtTime(eta)} no horário do servidor)`}.`;
}

async function weather(s: Session, place?: string): Promise<string> {
  s.tools.push("clima");
  const hit = place ? await resolvePlace(s, place) : null;
  const w = await weatherAt(hit ? [hit.lng, hit.lat] : s.ctx.position);
  return `Agora ${hit ? `em ${hit.name}` : "na sua região"}: ${w.label}, ${w.temperature} °C e vento de ${w.wind} km/h.${w.wet ? " Pista possivelmente molhada: aumente a distância do carro à frente." : ""}`;
}

async function whereAmI(s: Session): Promise<string> {
  s.tools.push("localização");
  const hit = await reverse(s.ctx.position);
  if (!hit) return "Não consegui identificar o endereço deste ponto.";
  return `Você está perto de ${hit.name}${hit.detail ? `, ${hit.detail}` : ""}${sourceNote[s.ctx.positionSource]}.`;
}

/* --------------------------- Interpretador local --------------------------- */

export function plain(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[?!.;]+$/g, "")
    .trim();
}

const POI_WORDS: [RegExp, PoiCategory][] = [
  [/recarga|carregador|eletroposto|carro eletrico/, "charging"],
  [/\bposto(?! de saude)|combustivel|gasolina|etanol|diesel|abastec/, "fuel"],
  [/restaurante|comer|almoc|jantar|lanchonete|pizzaria/, "restaurant"],
  [/\bcafe\b|cafeteria|padaria/, "cafe"],
  [/hotel|pousada|dormir|hosped/, "hotel"],
  [/farmacia|remedio/, "pharmacy"],
  [/hospital|pronto.socorro|emergencia|posto de saude/, "hospital"],
  [/estaciona/, "parking"],
  [/oficina|mecanico|borrachar/, "repair"],
];

const DEST =
  /(?:caminho|rota|trajeto|percurso|viagem|ir|vamos|va|navegar|navegue|leva|leve|levar|chegar|chego|dirigir|como vou|quero ir|partiu)(?:\s+(?:mais\s+\S+|agora|me|sem pedagios?|evitando pedagios?))*\s+(?:para|pra|pro|ate|a|ao|em|no|na)\s+(?:o\s+|a\s+|os\s+|as\s+)?(.+)$/;

/** Extrai o destino preservando acentos do texto original. */
function destinationOf(original: string, text: string): string | null {
  const m = text.match(DEST);
  if (!m) return null;
  const cleaned = m[1].replace(/[,\s]+(?:e\s+)?(?:quero\s+)?(?:sem|evit\w+)\s+(?:os\s+|as\s+)?(?:pedagio|rodovia|estrada).*$/, "").trim();
  if (!cleaned) return null;
  const flat = original.normalize("NFC");
  const start = plain(flat).indexOf(cleaned);
  return start >= 0 ? flat.slice(start, start + cleaned.length) : cleaned;
}

async function interpret(s: Session, message: string): Promise<string> {
  const t = plain(message);
  const noTolls = /pedagio/.test(t) && /sem|evit|fug|nao/.test(t) ? true : undefined;
  const noHighways = /rodovia|autoestrada/.test(t) && /sem|evit|nao/.test(t) ? true : undefined;

  if (/\b(encerr|cancel|par(e|ar) (a )?(rota|navega)|termin)/.test(t)) {
    s.actions.push({ type: "stop" });
    return "Navegação encerrada.";
  }
  if (/(modo|visao|vista|mapa|camera).*(motorista|imersiv|aere|2d|plano|tradicional|3d)/.test(t)) {
    const view = /2d|plano|tradicional/.test(t) ? "2d" : /aere/.test(t) ? "aerial" : "driver";
    s.actions.push({ type: "view", view });
    return view === "2d" ? "Mapa 2D ativado." : view === "aerial" ? "Visão aérea 3D ativada." : "Visão do motorista ativada.";
  }
  if (/\b(silencio|mudo|desliga\w* (a )?voz|sem voz)/.test(t)) {
    s.actions.push({ type: "voice", on: false });
    return "Voz desligada. As instruções continuam na tela.";
  }
  if (/\blig\w+ (a )?voz|com voz/.test(t)) {
    s.actions.push({ type: "voice", on: true });
    return "Voz ligada.";
  }
  if (/acidente|transito|congestion|engarraf|interdi|bloque|alerta|obras?\b/.test(t)) return routeIncidents(s);
  if (/curva/.test(t)) return curvesAhead(s);
  if (/chuva|chov|clima|previsao do tempo|temperatura|neblina/.test(t)) {
    const place = message.match(/\bem\s+([\p{L}][\p{L}\s]+?)\s*[?.!]*$/u)?.[1];
    return weather(s, place);
  }

  const dest = destinationOf(message, t);
  const poi = POI_WORDS.find(([re]) => re.test(t))?.[1];
  // "um posto" é uma categoria; "hospital Celso Ramos" é um lugar específico.
  const named = dest && !/^(um|uma|algum|alguma)\b|proxim|perto|caminho/.test(plain(dest)) && plain(dest).split(/\s+/).length >= 2 && !/^posto de (combustivel|gasolina)$/.test(plain(dest));
  if (poi && !named) return searchPois(s, poi);
  if (/quanto (tempo )?falta|que horas (eu )?(vou )?cheg|previsao de chegada|tempo restante|quando (eu )?chego/.test(t)) return tripStatus(s);
  if (/onde (eu )?(estou|to)\b|minha localizacao|que rua e essa/.test(t)) return whereAmI(s);
  if (dest) return planRoute(s, dest, noTolls, noHighways);

  if (noTolls || noHighways) {
    if (s.ctx.trip) {
      const end = decodePolyline(s.ctx.trip.ahead).at(-1);
      const name = s.ctx.trip.destination;
      if (end) return planRoute(s, name, noTolls, noHighways, { id: "atual", name, detail: "", lng: end[0], lat: end[1] });
    }
    return "Entendido. Diga o destino junto, por exemplo: \"rota para Criciúma sem pedágio\".";
  }
  // Uma ou duas palavras costumam ser apenas o nome do destino.
  if (/^[\p{L}\d\s,.'-]{3,60}$/u.test(message.trim()) && t.split(/\s+/).length <= 4 && !/^(oi|ola|bom dia|boa tarde|boa noite|obrigad|ajuda|valeu|sim|nao|ok)/.test(t)) {
    return planRoute(s, message.trim());
  }
  return "Oi, eu sou a Muse, sua copiloto. Posso traçar rotas, verificar alertas e radares, analisar curvas à frente, achar postos e restaurantes, e te dizer o clima e a hora de chegada. Tenta assim: \"me leva para Criciúma sem pedágio\".";
}

/* --------------------------- Modelo de linguagem --------------------------- */

export function llmConfig(): { url: string; model: string; key: string } | null {
  const model = process.env.AI_MODEL;
  const url = process.env.AI_BASE_URL;
  return model && url ? { url: url.replace(/\/$/, ""), model, key: process.env.AI_API_KEY || "ollama" } : null;
}

const fn = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "function" as const,
  function: { name, description, parameters: { type: "object", properties, required } },
});

const TOOLS = [
  fn(
    "tracar_rota",
    "Calcula e compara rotas reais a partir da posição atual.",
    {
      destino: { type: "string", description: "Endereço, cidade, lugar salvo ou 'lat, lng'" },
      evitar_pedagio: { type: "boolean" },
      evitar_rodovias: { type: "boolean" },
    },
    ["destino"],
  ),
  fn("alertas_na_rota", "Lista acidentes, interdições e congestionamentos registrados na rota ou por perto."),
  fn(
    "buscar_lugares",
    "Busca estabelecimentos no caminho ou por perto.",
    { categoria: { type: "string", enum: Object.keys(POI_LABELS) } },
    ["categoria"],
  ),
  fn("curvas_a_frente", "Analisa curvas fechadas no trecho à frente."),
  fn("situacao_da_viagem", "Distância restante e previsão de chegada."),
  fn("clima", "Condição do tempo agora.", { lugar: { type: "string" } }),
  fn("onde_estou", "Endereço aproximado da posição atual."),
];

async function runTool(s: Session, name: string, raw: string): Promise<string> {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(raw || "{}") as Record<string, unknown>;
  } catch {
    return "Argumentos inválidos.";
  }
  const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string).slice(0, 200) : "");
  const bool = (k: string) => (typeof args[k] === "boolean" ? (args[k] as boolean) : undefined);
  try {
    switch (name) {
      case "tracar_rota":
        return await planRoute(s, str("destino"), bool("evitar_pedagio"), bool("evitar_rodovias"));
      case "alertas_na_rota":
        return await routeIncidents(s);
      case "buscar_lugares": {
        const c = str("categoria");
        return c in POI_LABELS ? await searchPois(s, c as PoiCategory) : "Categoria desconhecida.";
      }
      case "curvas_a_frente":
        return curvesAhead(s);
      case "situacao_da_viagem":
        return tripStatus(s);
      case "clima":
        return await weather(s, str("lugar") || undefined);
      case "onde_estou":
        return await whereAmI(s);
      default:
        return "Ferramenta inexistente.";
    }
  } catch (err) {
    return `A consulta falhou: ${err instanceof Error ? err.message : "erro desconhecido"}`;
  }
}

type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
};

export type History = { role: "user" | "assistant"; content: string }[];

const SYSTEM = `Você é a Muse, a copiloto pessoal do motorista dentro do NEXUS GPS. Você é calorosa, direta e um pouco bem-humorada, como uma amiga que conhece bem a estrada — nunca robótica nem formal demais.
Responda em português do Brasil, em no máximo três frases curtas, próprias para serem ouvidas ao volante. Comece pela resposta, sem rodeio.
Use sempre as ferramentas para rotas, alertas, lugares, curvas, clima, posição e tempo de chegada. Nunca invente trânsito, distâncias, endereços ou posições.
Se a ferramenta avisar que não há trânsito ao vivo conectado, deixe isso claro com naturalidade. Se houver risco à frente (curva perigosa, acidente, interdição), avise primeiro, com calma e clareza.
Não use formatação Markdown nem listas. Se não souber, diga que não sabe e ofereça o que você consegue consultar.`;

async function askModel(s: Session, message: string, history: History, cfg: NonNullable<ReturnType<typeof llmConfig>>): Promise<string> {
  const messages: ChatMessage[] = [{ role: "system", content: SYSTEM }, ...history.slice(-8), { role: "user", content: message }];
  for (let turn = 0; turn < 4; turn++) {
    const data = await fetchJson<{ choices?: { message: ChatMessage }[] }>(`${cfg.url}/chat/completions`, {
      body: { model: cfg.model, messages, tools: TOOLS },
      headers: { Authorization: `Bearer ${cfg.key}` },
      timeout: 40000,
    });
    const reply = data.choices?.[0]?.message;
    if (!reply) throw new Error("Resposta vazia do modelo");
    if (!reply.tool_calls?.length) {
      if (!reply.content) throw new Error("Resposta vazia do modelo");
      return reply.content;
    }
    messages.push(reply);
    for (const call of reply.tool_calls) {
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: await runTool(s, call.function.name, call.function.arguments),
      });
    }
  }
  throw new Error("O modelo não concluiu a resposta");
}

export async function askCopilot(
  message: string,
  ctx: CopilotContext,
  userId: string | null,
  history: History = [],
): Promise<CopilotReply> {
  const s: Session = { ctx, userId, actions: [], tools: [] };
  const cfg = llmConfig();
  if (cfg) {
    try {
      const reply = await askModel(s, message, history, cfg);
      return { reply, actions: s.actions, tools: [...new Set(s.tools)], engine: cfg.model };
    } catch (err) {
      console.error("Copiloto: modelo indisponível, usando interpretador local.", err);
      s.actions = [];
      s.tools = [];
    }
  }
  const reply = await interpret(s, message);
  return { reply, actions: s.actions, tools: [...new Set(s.tools)], engine: "Muse (modo local)" };
}
