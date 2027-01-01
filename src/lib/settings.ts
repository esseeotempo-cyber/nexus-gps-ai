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
  /** Evitar estrada de chão/sem asfalto (pedido do Felipe). */
  avoidUnpaved: z.boolean().default(true),
  avoidHighways: z.boolean().default(false),
  view: z.enum(["2d", "physical", "aerial", "driver"]).default("driver"),
  voice: z.boolean().default(true),
  /** URI da voz TTS escolhida no dispositivo; vazio seleciona automaticamente. */
  voiceName: z.string().max(256).default(""),
  userVoiceDefault: z.boolean().default(true),
  /** Multiplicador da antecedência das instruções. */
  lead: z.number().min(0.7).max(1.6).default(1.6),
  /** Ajusta a antecedência automaticamente pelas viagens gravadas. */
  adaptive: z.boolean().default(true),
  /** LGPD: gravar o resumo das viagens só com consentimento explícito. */
  recordDrives: z.boolean().default(false),
  /** Correção do velocímetro em km/h (pedida pelo Felipe: +30). Configurável. */
  speedCorrectionKmh: z.number().min(-30).max(60).default(35),
  /** Marca a calibração já ajustada (+30 -> +20 em 2026-12-30) para não reaplicar. */
  speedCorrectionVersion: z.number().default(2),
});
export type Settings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({});

/** Aceita dados antigos ou parciais sem quebrar. */
export function normalizeSettings(value: unknown): Settings {
  const merged = { ...DEFAULT_SETTINGS, ...(value && typeof value === "object" ? value : {}) };
  // Felipe pediu baixar 10 km/h: quem estava em +30 vai para +20 uma vez.
  if (!merged.speedCorrectionVersion) {
    if (merged.speedCorrectionKmh === 30) merged.speedCorrectionKmh = 20;
    merged.speedCorrectionVersion = 1;
  }
  if (merged.speedCorrectionVersion < 2) {
    // Felipe pediu +15 km/h em 2027-01-01: de +20 para +35.
    merged.speedCorrectionKmh = Math.min(60, merged.speedCorrectionKmh + 15);
    merged.speedCorrectionVersion = 2;
  }
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}
