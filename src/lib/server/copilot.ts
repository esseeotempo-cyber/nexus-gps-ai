import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { places } from "@/db/schema";
import { decodePolyline, Path } from "@/lib/geo";
import { fmtDistance, fmtDuration, fmtTime, INCIDENT_LABELS, POI_LABELS } from "@/lib/format";
import type { Profile } from "@/lib/settings";
import type { CopilotAction, CopilotControl, CopilotReply, CopilotSettingsPatch, LngLat, PlaceHit, PoiCategory } from "@/lib/types";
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
  const extra = category === "help" ? " As bases da concessionária costumam ter café, banheiro e internet." : "";
  return `Encontrei ${items.length} ${label}. O mais próximo é ${first.name}, a ${fmtDistance(first.distance)} ${rel}${second ? `; depois, ${second.name}, a ${fmtDistance(second.distance)}` : ""}.${extra} Toque no mapa para ver ou adicionar como parada.`;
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

/* ------------------------- Controle total do app ------------------------- */

/** Registra um comando de controle para o cliente aplicar e devolve a confirmação. */
function control(s: Session, cmd: CopilotControl, reply: string, tool = "controle do app"): string {
  s.tools.push(tool);
  s.actions.push({ type: "control", control: cmd });
  return reply;
}

function applySettings(s: Session, patch: CopilotSettingsPatch, reply: string): string {
  return control(s, { command: "settings", patch }, reply, "configurações");
}

const PROFILE_LABELS: Record<NonNullable<CopilotSettingsPatch["profile"]>, string> = {
  equilibrada: "equilibrada",
  rapida: "mais rápida",
  segura: "mais segura",
  economica: "mais econômica",
};

const CRITERION_LABELS = {
  fastest: "mais rápida",
  shortest: "mais curta",
  cheapest: "mais barata, com menos pedágio",
  first: "recomendada",
} as const;

/** Adiciona parada em lugar nomeado ou no estabelecimento mais próximo da categoria. */
async function addStop(s: Session, placeText: string, category?: PoiCategory): Promise<string> {
  s.tools.push("paradas");
  if (category) {
    const ahead = s.ctx.trip ? decodePolyline(s.ctx.trip.ahead) : undefined;
    const items = await findPois(category, s.ctx.position, ahead);
    const label = POI_LABELS[category].toLowerCase();
    if (!items.length)
      return ahead
        ? `Não achei ${label} a menos de 900 m da rota nos próximos 60 km para adicionar como parada.`
        : `Não achei ${label} a até 8 km daqui para adicionar como parada.`;
    const first = items[0];
    s.actions.push({ type: "control", control: { command: "add-stop", place: first } });
    return `Parada adicionada: ${first.name}, a ${fmtDistance(first.distance)} ${ahead ? "à frente na rota" : "daqui"}.`;
  }
  const place = await resolvePlace(s, placeText);
  if (!place)
    return /casa|trabalho/.test(plain(placeText))
      ? `Você ainda não salvou "${placeText}". Cadastre em Lugares e eu adiciono como parada.`
      : `Não encontrei "${placeText}" para adicionar como parada. Tente incluir a cidade ou o estado.`;
  s.actions.push({ type: "control", control: { command: "add-stop", place } });
  return `Parada adicionada: ${place.name}. Recalculo a rota passando por lá.`;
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
  [/banheiro|sanitario|wc\b/, "toilets"],
  [/posto de ajuda|ajuda na rodovia|concessionaria|base de atendimento|\bsau\b|area de descanso|parada de descanso/, "help"],
  [/lanchonete|lanche|fast.?food|hamburguer/, "snack"],
  [/recarga|carregador|eletroposto|carro eletrico/, "charging"],
  [/\bposto(?! de saude)|combustivel|gasolina|etanol|diesel|abastec/, "fuel"],
  [/restaurante|comer|comida|almoc|jantar|janta|pizzaria/, "restaurant"],
  [/\bcafe\b|cafeteria|padaria/, "cafe"],
  [/hotel|pousada|motel|dormir|hosped/, "hotel"],
  [/farmacia|remedio/, "pharmacy"],
  [/hospital|pronto.socorro|emergencia|posto de saude/, "hospital"],
  [/estaciona/, "parking"],
  [/oficina|mecanico|borrachar|pneu|guincho/, "repair"],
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

  /* Controle total: comandos diretos sobre as funções do app. */
  const off = /\b(desliga|desligar|fecha|fechar|esconde|esconder|tira|tirar|para de|parar de|encerra|encerrar|termina|terminar)\b/.test(t);
  if (/sem rota|sem destino|modo livre|dirigir livre|so dirigir|navegacao livre/.test(t))
    return control(s, { command: "free-drive", on: !off }, off ? "Modo livre encerrado." : "Modo livre ligado: sem destino, eu sigo você no mapa com velocidade, radares e trânsito.");
  if (/simul\w+.*(rota|navega|viagem|trajeto)|^(simula|simular)( a rota| a navegacao)?$/.test(t))
    return control(s, { command: "start-navigation", mode: "simulation" }, "Simulação iniciada. É só acompanhar o carro.");
  if (
    /(comec\w+|inici\w+|liga\w*|bora|vamos|partiu).*(navega|rota|viagem|trajeto)/.test(t) ||
    /^(vamos|bora|partiu|pode ir|comeca|inicia|vai)( la| ai| agora| nessa)?$/.test(t)
  )
    return control(s, { command: "start-navigation", mode: "gps" }, "Navegação iniciada. Boa viagem, eu fico de olho no caminho.");

  // Parada: "passa no posto X antes", "adiciona parada em Y", "para num restaurante antes".
  const stopMatch =
    t.match(/(?:adiciona|inclui|coloca|bota|poe)\w*\s+(?:uma\s+)?parada\s+(?:em|no|na|ao|a|num|numa)\s+(.+)$/) ??
    t.match(/(?:passa|passar|para|parar)\s+(?:antes\s+)?(?:em|no|na|ao|a|num|numa)\s+(.+?)(?:\s+antes)?$/);
  if (stopMatch) {
    const wanted = stopMatch[1].replace(/\s+antes$/, "").trim();
    const category = POI_WORDS.find(([re]) => re.test(wanted))?.[1];
    const generic = /^(um|uma|algum|alguma|o|a)?\s*(posto( de combustivel| de gasolina)?|restaurante|cafe|hotel|farmacia|hospital|estacionamento|oficina|carregador|recarga( eletrica)?)$/.test(wanted);
    if (category && generic) return addStop(s, wanted, category);
    const start = plain(message.normalize("NFC")).indexOf(wanted);
    const original = start >= 0 ? message.normalize("NFC").slice(start, start + wanted.length) : wanted;
    return addStop(s, original.replace(/\s+antes$/i, "").trim());
  }

  if (/(salva|salvar|guarda|guardar|baixa|baixar)\w*\s+.*(rota|trajeto|caminho)|rota\s+(para|pra)\s+offline|offline/.test(t) && !/(apaga|remove|exclui|limpa)/.test(t))
    return control(s, { command: "save-route" }, "Salvando a rota no celular, com o mapa do caminho, para navegar sem internet.");
  if (/(limpa|apaga|remove|tira|exclui)\w*\s+(a\s+|o\s+)?(rota|destino|trajeto)\b/.test(t))
    return control(s, { command: "clear-route" }, "Rota limpa. Para onde vamos agora?");
  if (/(inverte|inverter|troca|trocar)\w*\s+.*(origem|destino|sentido)|inverte a rota|rota de volta|volta pelo mesmo caminho|sentido contrario/.test(t))
    return control(s, { command: "swap-origin-destination" }, "Inverti origem e destino e recalculo a rota.");

  // Alternativa de rota já calculada (sem destino novo na frase).
  const criterion = /mais rapida|menor tempo|chegar (mais )?cedo|mais veloz/.test(t)
    ? ("fastest" as const)
    : /mais curta|menor distancia|menos km/.test(t)
      ? ("shortest" as const)
      : /mais barata|mais economica|menor pedagio|menos pedagio/.test(t)
        ? ("cheapest" as const)
        : /primeira (rota|alternativa|opcao)|rota (recomendada|original|principal)/.test(t)
          ? ("first" as const)
          : null;
  const profileMatch = t.match(/(?:perfil|modo)\s+(?:de rota\s+)?(equilibrad\w+|rapid\w+|segur\w+|economic\w+)/);
  if (profileMatch) {
    const profile = profileMatch[1].startsWith("equilibrad")
      ? ("equilibrada" as const)
      : profileMatch[1].startsWith("rapid")
        ? ("rapida" as const)
        : profileMatch[1].startsWith("segur")
          ? ("segura" as const)
          : ("economica" as const);
    return applySettings(s, { profile }, `Perfil de rota ${PROFILE_LABELS[profile]} ativado.`);
  }
  if (/rota (mais )?segura|prioriza\w*\s+(a\s+)?seguranca/.test(t))
    return applySettings(s, { profile: "segura" }, "Perfil de rota mais segura ativado.");
  if (criterion && /(rota|alternativa|caminho|opcao|escolh\w+|troc\w+|usa\b|pega|fica com|vai pel[ao]|quero (a|o))/.test(t))
    return control(s, { command: "select-route", criterion }, `Escolhi a rota ${CRITERION_LABELS[criterion]}.`);

  if (/(para|parar|deixa|deixar) de seguir|nao segue|libera o mapa|solta o mapa/.test(t))
    return control(s, { command: "follow", on: false }, "Parei de seguir o carro. O mapa fica onde você deixar.");
  if (/recentraliza|segue o carro|volta a seguir|seguir o carro|acompanha o carro|centra no carro/.test(t))
    return control(s, { command: "follow", on: true }, "Recentralizei no carro e volto a acompanhar você.");
  if (/camera (interna|de dentro|do motorista|no painel)|cockpit|dentro do carro|visao interna/.test(t))
    return control(s, { command: "camera", camera: "cockpit" }, "Câmera interna ativada, de dentro do carro.");
  if (/camera (atras|externa|de fora)|atras do carro|visao externa/.test(t))
    return control(s, { command: "camera", camera: "chase" }, "Câmera atrás do carro ativada.");
  if (/fotos? (reais )?(da rua|da via|do local)|street ?view|rua de verdade/.test(t))
    return control(
      s,
      { command: "street-photos", on: !off },
      off ? "Fotos reais da rua fechadas." : "Abrindo as fotos reais da rua ao lado do mapa.",
    );
  if (/(registra|reporta|marca|quero avisar|avisa)\w*\s+.*(alerta|acidente|perigo|obra|congestionamento|interdicao|alagamento)|abrir? (o )?registrar alerta/.test(t))
    return control(s, { command: "open-dialog", dialog: "report" }, "Abri o registro de alerta. Toque no tipo da ocorrência.");
  if (/compartilh\w+.*(chegada|localizacao|rota|viagem)|manda (a\s+|minha\s+)?localizacao|compartilha com/.test(t))
    return control(s, { command: "open-dialog", dialog: "share" }, "Abri o compartilhar chegada para você enviar o link.");
  if (/(nao grava|para de gravar|desliga\w* a gravacao|encerra\w* a gravacao)\w*\s+.*viagens|grava\w*\s+(as\s+)?viagens|registra\w*\s+(as\s+)?viagens/.test(t)) {
    const on = !/nao grava|para de gravar|desliga|encerra/.test(t);
    return applySettings(s, { recordDrives: on }, on ? "Gravação das viagens ligada." : "Gravação das viagens desligada.");
  }
  if (/grava\w*\s+.*(trilha|trajeto|percurso)|gravacao de trilha|(para|parar|encerra\w*|termina\w*|desliga\w*)\s+.*(grava|trilha)/.test(t))
    return control(
      s,
      { command: "trail-recording", on: !off },
      off ? "Gravação de trilha encerrada e salva." : "Gravação de trilha iniciada.",
    );
  if (/bussola/.test(t))
    return control(s, { command: "compass", on: !off }, off ? "Bússola desligada." : "Ligando a bússola.");

  // Configurações sem destino na frase ("rota para X sem pedágio" cai no traçar rota).
  const destEarly = destinationOf(message, t);
  if (!destEarly && /pedagio/.test(t) && /(pode|aceita|permite|libera|nao evita|com pedagio)/.test(t))
    return applySettings(s, { avoidTolls: false }, "Beleza, pedágio liberado nas próximas rotas.");
  if (!destEarly && noTolls) return applySettings(s, { avoidTolls: true }, "Evitar pedágio ligado. Recalculo sem pedágio quando der.");
  if (!destEarly && /(rodovia|autoestrada)/.test(t) && /(pode|aceita|permite|libera|nao evita)/.test(t))
    return applySettings(s, { avoidHighways: false }, "Rodovias liberadas nas próximas rotas.");
  if (!destEarly && noHighways) return applySettings(s, { avoidHighways: true }, "Evitar rodovias ligado.");
  if (/(avisa|avisos?|instrucoes?|alertas?|antecedencia)\w*\s+.*(mais cedo|antes|maior|com antecedencia)|mais antecedencia/.test(t))
    return applySettings(s, { leadDelta: 0.15 }, "Avisos mais cedo a partir de agora.");
  if (/(avisa|avisos?|instrucoes?|alertas?|antecedencia)\w*\s+.*(mais tarde|menor|depois)|menos antecedencia|em cima da hora/.test(t))
    return applySettings(s, { leadDelta: -0.15 }, "Avisos mais tarde, pertinho da manobra.");

  if (/(modo|visao|vista|mapa|camera).*(motorista|imersiv|aere|fisico|2d|plano|tradicional|3d)/.test(t)) {
    const view = /2d|plano|tradicional/.test(t) ? "2d" : /fisico/.test(t) ? "physical" : /aere/.test(t) ? "aerial" : "driver";
    s.actions.push({ type: "view", view });
    return view === "2d"
      ? "Mapa 2D ativado."
      : view === "physical"
        ? "Mapa físico ativado."
        : view === "aerial"
          ? "Visão aérea 3D ativada."
          : "Visão do motorista ativada.";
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
  return "Oi, eu sou a Muse, sua copiloto e assumo o app inteiro: traço e troco rotas, adiciono paradas, começo e encerro a navegação, mudo câmera e visão, ligo fotos da rua, bússola e gravação de trilha, salvo a rota no celular para navegar sem internet, ajusto perfil, pedágio, voz e antecedência dos avisos, e ainda verifico alertas, radares, curvas, clima e chegada. Tenta assim: \"me leva para Criciúma sem pedágio\" e depois \"começa\".";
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
  fn(
    "controlar_app",
    "Executa um comando direto no app: iniciar navegação ou simulação com a rota ativa, salvar a rota no celular para navegar sem internet, escolher alternativa de rota, limpar a rota, inverter origem e destino, seguir ou parar de seguir o carro, trocar a câmera (atrás do carro ou interna), ligar/desligar fotos reais da rua, abrir registrar alerta ou compartilhar chegada, iniciar/parar gravação de trilha e ligar/desligar a bússola. Para escolher_rota, informe o critério.",
    {
      comando: {
        type: "string",
        enum: [
          "iniciar_navegacao",
          "iniciar_simulacao",
          "encerrar_navegacao",
          "salvar_rota",
          "escolher_rota",
          "limpar_rota",
          "inverter_origem_destino",
          "seguir_carro",
          "parar_de_seguir",
          "camera_atras",
          "camera_interna",
          "ligar_fotos_da_rua",
          "desligar_fotos_da_rua",
          "registrar_alerta",
          "compartilhar_chegada",
          "gravar_trilha",
          "parar_trilha",
          "ligar_bussola",
          "desligar_bussola",
        ],
      },
      criterio: { type: "string", enum: ["mais_rapida", "mais_curta", "mais_barata", "recomendada"] },
    },
    ["comando"],
  ),
  fn(
    "adicionar_parada",
    "Adiciona uma parada à rota: informe o lugar pelo nome ou uma categoria para parar no estabelecimento mais próximo no caminho (ex.: posto de combustível).",
    {
      lugar: { type: "string", description: "Nome do lugar da parada, com cidade se souber" },
      categoria: { type: "string", enum: Object.keys(POI_LABELS) },
    },
  ),
  fn(
    "ajustar_configuracao",
    "Muda configurações do app: perfil de rota, evitar pedágio, evitar rodovias, voz, antecedência dos avisos (0.7 a 1.6, maior avisa mais cedo) e gravar o resumo das viagens.",
    {
      perfil: { type: "string", enum: ["equilibrada", "rapida", "segura", "economica"] },
      evitar_pedagio: { type: "boolean" },
      evitar_rodovias: { type: "boolean" },
      voz: { type: "boolean" },
      antecedencia: { type: "number", minimum: 0.7, maximum: 1.6 },
      gravar_viagens: { type: "boolean" },
    },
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
  const num = (k: string) => (typeof args[k] === "number" && Number.isFinite(args[k]) ? (args[k] as number) : undefined);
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
      case "controlar_app": {
        const comando = str("comando");
        const criterion =
          str("criterio") === "mais_curta"
            ? ("shortest" as const)
            : str("criterio") === "mais_barata"
              ? ("cheapest" as const)
              : str("criterio") === "recomendada"
                ? ("first" as const)
                : ("fastest" as const);
        switch (comando) {
          case "iniciar_navegacao":
            return control(s, { command: "start-navigation", mode: "gps" }, "Navegação iniciada com a rota ativa.");
          case "iniciar_simulacao":
            return control(s, { command: "start-navigation", mode: "simulation" }, "Simulação iniciada com a rota ativa.");
          case "encerrar_navegacao":
            s.tools.push("controle do app");
            s.actions.push({ type: "stop" });
            return "Navegação encerrada.";
          case "salvar_rota":
            return control(s, { command: "save-route" }, "Rota salva no celular, com o mapa do caminho, para navegar sem internet.");
          case "escolher_rota":
            return control(s, { command: "select-route", criterion }, `Rota ${CRITERION_LABELS[criterion]} selecionada.`);
          case "limpar_rota":
            return control(s, { command: "clear-route" }, "Rota e destino limpos.");
          case "inverter_origem_destino":
            return control(s, { command: "swap-origin-destination" }, "Origem e destino invertidos.");
          case "seguir_carro":
            return control(s, { command: "follow", on: true }, "Mapa recentralizado seguindo o carro.");
          case "parar_de_seguir":
            return control(s, { command: "follow", on: false }, "Mapa parado, sem seguir o carro.");
          case "camera_atras":
            return control(s, { command: "camera", camera: "chase" }, "Câmera atrás do carro.");
          case "camera_interna":
            return control(s, { command: "camera", camera: "cockpit" }, "Câmera interna do carro.");
          case "ligar_fotos_da_rua":
            return control(s, { command: "street-photos", on: true }, "Fotos reais da rua abertas.");
          case "desligar_fotos_da_rua":
            return control(s, { command: "street-photos", on: false }, "Fotos reais da rua fechadas.");
          case "registrar_alerta":
            return control(s, { command: "open-dialog", dialog: "report" }, "Tela de registrar alerta aberta para o motorista escolher o tipo.");
          case "compartilhar_chegada":
            return control(s, { command: "open-dialog", dialog: "share" }, "Tela de compartilhar chegada aberta.");
          case "gravar_trilha":
            return control(s, { command: "trail-recording", on: true }, "Gravação de trilha iniciada.");
          case "parar_trilha":
            return control(s, { command: "trail-recording", on: false }, "Gravação de trilha encerrada e salva.");
          case "ligar_bussola":
            return control(s, { command: "compass", on: true }, "Bússola ligada (pode pedir permissão do aparelho).");
          case "desligar_bussola":
            return control(s, { command: "compass", on: false }, "Bússola desligada.");
          default:
            return "Comando desconhecido.";
        }
      }
      case "adicionar_parada": {
        const categoria = str("categoria");
        if (categoria in POI_LABELS) return await addStop(s, "", categoria as PoiCategory);
        const lugar = str("lugar");
        return lugar ? await addStop(s, lugar) : "Informe o lugar ou a categoria da parada.";
      }
      case "ajustar_configuracao": {
        const patch: CopilotSettingsPatch = {};
        const perfil = str("perfil");
        if (perfil === "equilibrada" || perfil === "rapida" || perfil === "segura" || perfil === "economica") patch.profile = perfil;
        if (bool("evitar_pedagio") !== undefined) patch.avoidTolls = bool("evitar_pedagio");
        if (bool("evitar_rodovias") !== undefined) patch.avoidHighways = bool("evitar_rodovias");
        if (bool("voz") !== undefined) patch.voice = bool("voz");
        const lead = num("antecedencia");
        if (lead !== undefined) patch.lead = Math.min(1.6, Math.max(0.7, lead));
        if (bool("gravar_viagens") !== undefined) patch.recordDrives = bool("gravar_viagens");
        if (!Object.keys(patch).length) return "Nenhuma configuração válida informada.";
        return applySettings(s, patch, "Configuração atualizada no app.");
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
Você tem controle total do app e deve executar, não só explicar: iniciar e encerrar a navegação, salvar a rota no celular para navegar sem internet, escolher a alternativa mais rápida, curta ou barata, adicionar paradas, limpar a rota, inverter origem e destino, seguir ou soltar o carro no mapa, trocar a câmera, abrir fotos reais da rua, registrar alerta, compartilhar a chegada, gravar trilha, ligar a bússola e ajustar perfil de rota, pedágio, rodovias, voz, antecedência dos avisos e gravação de viagens. Quando o motorista mandar fazer algo que uma ferramenta faz, chame a ferramenta e confirme em uma frase curta o que foi feito.
Se a ferramenta avisar que não há trânsito ao vivo conectado, deixe isso claro com naturalidade. Se houver risco à frente (curva perigosa, acidente, interdição), avise primeiro, com calma e clareza.
Não use formatação Markdown nem listas. Se não souber, diga que não sabe e ofereça o que você consegue consultar.`;

let discoveredModel: string | null = null;

async function discoverModel(cfg: NonNullable<ReturnType<typeof llmConfig>>): Promise<string | null> {
  if (discoveredModel) return discoveredModel;
  try {
    const data = await fetchJson<{ data?: { id: string }[] }>(`${cfg.url}/models`, {
      headers: { Authorization: `Bearer ${cfg.key}` },
      timeout: 15000,
    });
    const ids = (data.data ?? []).map((m) => m.id);
    discoveredModel =
      ids.find((id) => /muse-spark/i.test(id) && !/contributor/i.test(id)) ??
      ids.find((id) => /muse-spark/i.test(id)) ??
      ids[0] ??
      null;
    if (discoveredModel) console.error(`Copiloto: usando modelo descoberto ${discoveredModel}`);
  } catch (err) {
    console.error("Copiloto: não consegui listar modelos.", err);
  }
  return discoveredModel;
}

async function askModel(s: Session, message: string, history: History, cfg: NonNullable<ReturnType<typeof llmConfig>>): Promise<string> {
  const messages: ChatMessage[] = [{ role: "system", content: SYSTEM }, ...history.slice(-8), { role: "user", content: message }];
  let model = cfg.model;
  for (let turn = 0; turn < 4; turn++) {
    let data: { choices?: { message: ChatMessage }[] };
    try {
      data = await fetchJson<{ choices?: { message: ChatMessage }[] }>(`${cfg.url}/chat/completions`, {
        body: { model, messages, tools: TOOLS },
        headers: { Authorization: `Bearer ${cfg.key}` },
        timeout: 40000,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (!/404|model_not_found/i.test(msg)) throw err;
      const found = await discoverModel(cfg);
      if (!found || found === model) throw err;
      model = found;
      turn--;
      continue;
    }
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
