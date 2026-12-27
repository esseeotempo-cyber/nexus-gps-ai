import { z } from "zod";

export const PROFILES = {
  equilibrada: "Equilibrada",
  rapida: "Mais rápida",
  segura: "Mais segura",
  economica: "Mais econômica",
} as const;
export type Profile = keyof typeof PROFILES;

export const VIEW_MODES = { "2d": "Mapa 2D", physical: "Mapa físico", aerial: "Aérea 3D", driver: "Motorista 3D" } as const;
export type ViewMode = keyof typeof VIEW_MODES;

export const settingsSchema = z.object({
  profile: z.enum(["equilibrada", "rapida", "segura", "economica"]).default("equilibrada"),
  avoidTolls: z.boolean().default(false),
  avoidHighways: z.boolean().default(false),
  view: z.enum(["2d", "physical", "aerial", "driver"]).default("driver"),
  voice: z.boolean().default(true),
  /** URI da voz TTS escolhida no dispositivo; vazio seleciona automaticamente. */
  voiceName: z.string().max(256).default(""),
  /** Fator multiplicador de calibração da velocidade GPS; 1 mantém a leitura original. */
  speedCalibrationFactor: z.number().min(0.8).max(1.2).default(1),
  /** Correção aditiva da velocidade GPS em km/h; não aplicada por padrão. */
  speedCalibrationOffsetKmh: z.number().min(-20).max(20).default(11.5),
  /** Multiplicador da antecedência das instruções. */
  lead: z.number().min(0.7).max(1.6).default(1),
  /** Ajusta a antecedência automaticamente pelas viagens gravadas. */
  adaptive: z.boolean().default(true),
  /** LGPD: gravar o resumo das viagens só com consentimento explícito. */
  recordDrives: z.boolean().default(false),
});
export type Settings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({});

/** Aceita dados antigos ou parciais sem quebrar. */
export function normalizeSettings(value: unknown): Settings {
  const merged = { ...DEFAULT_SETTINGS, ...(value && typeof value === "object" ? value : {}) };
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}
