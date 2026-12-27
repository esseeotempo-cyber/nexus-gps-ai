import { roundMeters, sayDistance } from "./format";
import type { Curve, Direction, Lane, Step } from "./types";

export type Stage = 0 | 1 | 2 | 3 | 4;
/** 0 = livre, 1 = prepare-se, 2 = posicione-se, 3 = execute, 4 = em curso */

const SIDE: Record<Direction, string> = {
  straight: "em frente",
  "slight-left": "à esquerda",
  left: "à esquerda",
  "sharp-left": "à esquerda",
  "slight-right": "à direita",
  right: "à direita",
  "sharp-right": "à direita",
  uturn: "no retorno",
};

const ORDINAL = ["", "primeira", "segunda", "terceira", "quarta", "quinta", "sexta", "sétima", "oitava"];

export function roadName(step: Pick<Step, "name" | "ref">): string {
  return step.name || step.ref;
}

function onto(step: Step): string {
  const name = roadName(step);
  return name ? ` para ${name}` : "";
}

/** Verbo no infinitivo ("entrar à direita") ou imperativo ("entre à direita"). */
function action(step: Step, mood: "inf" | "imp"): string {
  const pick = (inf: string, imp: string) => (mood === "inf" ? inf : imp);
  const side = SIDE[step.dir];
  switch (step.kind) {
    case "roundabout": {
      const exit = step.exit ? `${pick("pegar", "pegue")} a ${ORDINAL[step.exit] ?? `${step.exit}ª`} saída` : `${pick("seguir", "siga")} ${side}`;
      return `${pick("entrar", "entre")} na rotatória e ${exit}`;
    }
    case "roundabout-exit":
      return pick("sair da rotatória", "saia da rotatória");
    case "uturn":
      return pick("fazer o retorno", "faça o retorno");
    case "fork":
      return step.dir === "straight" ? pick("seguir em frente", "siga em frente") : `${pick("manter-se", "mantenha-se")} ${side}`;
    case "ramp":
      return step.dir === "straight" ? pick("pegar o acesso", "pegue o acesso") : `${pick("pegar", "pegue")} o acesso ${side}`;
    case "merge":
      return pick("entrar no fluxo", "entre no fluxo com atenção");
    case "ferry":
      return pick("embarcar na balsa", "embarque na balsa");
    case "stop":
      return pick("chegar à parada", "você chegou à parada");
    case "arrive":
      return pick("chegar ao destino", "você chegou ao destino");
    default:
      if (step.dir === "uturn") return pick("fazer o retorno", "faça o retorno");
      if (step.dir === "straight") return pick("seguir em frente", "siga em frente");
      if (step.dir.startsWith("slight")) return `${pick("virar levemente", "vire levemente")} ${side}`;
      if (step.dir.startsWith("sharp")) return `${pick("fazer curva fechada", "faça a curva fechada")} ${side}`;
      return `${pick("entrar", "entre")} ${side}`;
  }
}

export function shortInstruction(step: Step): string {
  const text = action(step, "imp");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Descreve as faixas válidas usando apenas dados reais de faixas do mapa. */
export function laneHint(lanes: Lane[] | undefined): string | null {
  if (!lanes || lanes.length < 2) return null;
  const valid = lanes.map((l) => l.valid);
  const count = valid.filter(Boolean).length;
  if (count === 0 || count === lanes.length) return null;
  const first = valid.indexOf(true);
  const last = valid.lastIndexOf(true);
  if (last - first + 1 !== count) return null;
  const words = count === 1 ? "a faixa" : `as ${["", "", "duas", "três", "quatro"][count] ?? count} faixas`;
  if (first === 0) return `use ${words} da esquerda`;
  if (last === lanes.length - 1) return `use ${words} da direita`;
  return `use ${words} do meio`;
}

export type Prompt = { text: string; stage: Stage; priority: "guide" | "info" };

export type GuidanceInput = {
  /** Metros percorridos na rota. */
  at: number;
  /** m/s */
  speed: number;
  /** metros */
  accuracy: number;
  /** Número de faixas no trecho atual, quando conhecido. */
  lanes: number;
  /** Antecedência preferida ou aprendida. */
  lead: number;
};

/** Manobras que não exigem ação do motorista. */
export function needsPrompt(step: Step): boolean {
  if (step.kind === "depart") return false;
  if (step.kind === "roundabout-exit") return false;
  return !(step.kind === "continue" && step.dir === "straight");
}

export function thresholds(speed: number, lead: number, accuracy: number) {
  // Em baixa precisão, a última instrução sai mais cedo para não chegar tarde.
  const slack = Math.min(40, Math.max(0, accuracy - 15));
  const near = Math.max(80, speed * 5 * lead) + slack;
  const mid = Math.max(200, speed * 12 * lead, near * 1.8);
  const far = Math.max(500, speed * 30 * lead, mid * 1.8);
  return { near, mid, far };
}

/**
 * Máquina de estados das instruções. Cada estágio é falado no máximo uma vez e só
 * avança, portanto uma instrução antiga nunca contradiz a atual. Se o motorista já
 * está perto demais, a voz se cala e só o painel visual permanece.
 */
export class Guidance {
  private index = 0;
  private stage: Stage = 0;
  private during = false;
  private afterAt: number | null = null;
  private curveSaid = -1;
  private readonly steps: Step[];

  constructor(
    steps: Step[],
    private readonly curves: Curve[],
    at = 0,
  ) {
    this.steps = steps.filter(needsPrompt);
    this.index = this.steps.findIndex((s) => s.at > at - 5);
    if (this.index < 0) this.index = this.steps.length;
  }

  next(): { step: Step; then: Step | null } | null {
    const step = this.steps[this.index];
    return step ? { step, then: this.steps[this.index + 1] ?? null } : null;
  }

  currentStage(): Stage {
    return this.during ? 4 : this.stage;
  }

  update(input: GuidanceInput): Prompt | null {
    const { at, speed } = input;
    let prompt: Prompt | null = null;

    // Passou da manobra: avança para a próxima.
    while (this.index < this.steps.length && this.steps[this.index].at < at - 4) {
      const done = this.steps[this.index];
      this.index++;
      this.stage = 0;
      const following = this.steps[this.index];
      const gap = following ? following.at - at : 0;
      if (done.kind !== "stop" && gap > 250) {
        this.during = true;
        this.afterAt = done.at + Math.max(45, speed * 4);
        if (/left|right/.test(done.dir) && done.kind !== "merge") {
          prompt = { text: "Continue acompanhando a via.", stage: 4, priority: "info" };
        }
      } else {
        this.during = false;
        this.afterAt = null;
      }
    }

    const step = this.steps[this.index];
    if (!step) return prompt;
    const dist = step.at - at;

    if (this.during && this.afterAt !== null && at >= this.afterAt) {
      this.during = false;
      this.afterAt = null;
      if (dist > 500) {
        return { text: `Rota atualizada. Continue por ${sayDistance(dist)}.`, stage: 0, priority: "info" };
      }
    }

    const t = thresholds(speed, input.lead, input.accuracy);
    // Rotatórias exigem preparação mais cedo: aumentar a antecedência dos três estágios.
    if (step.kind === "roundabout") {
      t.near *= 1.2;
      t.mid *= 1.35;
      t.far *= 1.5;
    }
    const stage: Stage = dist <= t.near ? 3 : dist <= t.mid ? 2 : dist <= t.far ? 1 : 0;
    if (stage > this.stage) {
      this.stage = stage;
      this.during = false;
      this.afterAt = null;
      const said = this.compose(step, stage, dist, input);
      if (said) return said;
    }
    return prompt ?? this.curveAlert(at, speed, dist);
  }

  private compose(step: Step, stage: Stage, dist: number, input: GuidanceInput): Prompt | null {
    const meters = sayDistance(dist);
    const then = this.steps[this.index + 1];
    if (stage === 1) {
      return { text: `A ${meters}, prepare-se para ${action(step, "inf")}${step.kind === "arrive" ? "" : onto(step)}.`, stage, priority: "guide" };
    }
    if (stage === 2) {
      // Chegadas não têm posicionamento; e se a execução é iminente, uma fala só basta.
      if (step.kind === "arrive" || step.kind === "stop") return null;
      if (dist < thresholds(input.speed, input.lead, input.accuracy).near + input.speed * 4) return null;
      const side = step.dir.includes("right") ? "direita" : step.dir.includes("left") ? "esquerda" : null;
      const hint = laneHint(step.lanes);
      if (hint) return { text: `A ${meters}, ${hint}.`, stage, priority: "guide" };
      const known = input.lanes >= 2 && input.accuracy <= 25;
      if (side && known && (step.kind === "turn" || step.kind === "ramp" || step.kind === "fork")) {
        return { text: `A ${meters}, continue na faixa da ${side}.`, stage, priority: "guide" };
      }
      return { text: `A ${meters}, ${action(step, "imp")}.`, stage, priority: "guide" };
    }
    // Tarde demais para falar com segurança: apenas orientação visual.
    if (input.speed > 5 && dist < input.speed * 1.2) return null;
    if (step.kind === "arrive") return { text: "Seu destino está logo à frente.", stage, priority: "guide" };
    if (step.kind === "stop") return { text: "Sua parada está logo à frente.", stage, priority: "guide" };
    let text = `${roundMeters(dist) >= 30 ? `A ${meters}, ` : "Agora, "}${action(step, "imp")}${onto(step)}`;
    if (then && then.kind !== "arrive" && then.at - step.at < 120) text += ` e, em seguida, ${action(then, "imp")}`;
    return { text: `${text}.`, stage, priority: "guide" };
  }

  private curveAlert(at: number, speed: number, maneuverDist: number): Prompt | null {
    const kmh = speed * 3.6;
    const horizon = Math.max(90, speed * 9);
    for (let i = this.curveSaid + 1; i < this.curves.length; i++) {
      const c = this.curves[i];
      if (c.at < at) {
        this.curveSaid = i;
        continue;
      }
      const d = c.at - at;
      if (d > horizon) return null;
      this.curveSaid = i;
      if (kmh > c.advisory + 8 && d > speed * 2 && maneuverDist > d + 120) {
        return {
          text: `Curva fechada à ${c.side === "right" ? "direita" : "esquerda"}. Reduza para ${c.advisory}.`,
          stage: 0,
          priority: "guide",
        };
      }
    }
    return null;
  }
}
