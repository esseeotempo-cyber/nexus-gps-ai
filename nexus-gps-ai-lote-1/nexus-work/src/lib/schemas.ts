import { z } from "zod";
import { settingsSchema } from "./settings";

const lat = z.number({ message: "Escolha um local válido." }).min(-90).max(90);
const lng = z.number({ message: "Escolha um local válido." }).min(-180).max(180);
const text = (max: number) => z.string().trim().max(max, `Use no máximo ${max} caracteres.`);

export const registerSchema = z.object({
  name: text(80).min(2, "Informe seu nome."),
  email: z.email("E-mail inválido.").max(200).transform((v) => v.trim().toLowerCase()),
  password: z.string().min(8, "A senha precisa de pelo menos 8 caracteres.").max(200),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(200),
  password: z.string().max(200),
});

export const placeSchema = z.object({
  name: text(80).min(1, "Dê um nome ao lugar."),
  category: z.enum(["casa", "trabalho", "favorito", "servico", "viagem"], { message: "Categoria inválida." }),
  address: text(240).default(""),
  notes: text(500).default(""),
  lat,
  lng,
});

export const tripSchema = z.object({
  title: text(100).min(1, "Dê um título à viagem."),
  originName: text(240).min(1, "Informe a origem."),
  originLat: lat,
  originLng: lng,
  destName: text(240).min(1, "Informe o destino."),
  destLat: lat,
  destLng: lng,
  departAt: z.iso.datetime({ message: "Data inválida." }).nullable().default(null),
  avoidTolls: z.boolean().default(false),
  avoidHighways: z.boolean().default(false),
  notes: text(500).default(""),
});

export const incidentSchema = z.object({
  type: z.enum(["acidente", "congestionamento", "interdicao", "obra", "perigo", "alagamento"], {
    message: "Tipo de alerta inválido.",
  }),
  severity: z.number().int().min(1).max(3).default(2),
  description: text(280).default(""),
  address: text(240).default(""),
  lat,
  lng,
  hours: z.number().min(0.5).max(168).default(2),
});

export const driveSchema = z.object({
  destName: text(240).min(1),
  distanceM: z.number().int().min(0).max(5000000),
  durationS: z.number().int().min(0).max(604800),
  overspeedPct: z.number().int().min(0).max(100),
  hardBrakes: z.number().int().min(0).max(10000),
  reroutes: z.number().int().min(0).max(1000),
});

export const shareSchema = z.object({
  destName: text(240).min(1),
  destLat: lat,
  destLng: lng,
  lat,
  lng,
  remainingM: z.number().int().min(0),
  remainingS: z.number().int().min(0),
  simulated: z.boolean(),
});

export const shareUpdateSchema = shareSchema
  .pick({ lat: true, lng: true, remainingM: true, remainingS: true })
  .extend({ arrived: z.boolean().default(false) });

export const mePatchSchema = z.object({
  name: text(80).min(2, "Informe seu nome.").optional(),
  settings: settingsSchema.partial().optional(),
});


export const vehicleSchema = z.object({
  brand: text(80).min(1, "Informe a marca."),
  model: text(100).min(1, "Informe o modelo."),
  year: z.number().int().min(1950).max(2100).nullable().default(null),
  engine: text(80).default(""),
  fuelType: z.enum(["gasolina", "etanol", "flex", "diesel", "gnv", "eletrico", "hibrido"]),
  tankCapacity: z.number().positive().max(500),
  declaredCityKmL: z.number().positive().max(100).nullable().default(null),
  declaredRoadKmL: z.number().positive().max(100).nullable().default(null),
});

export const refuelingSchema = z.object({
  vehicleId: z.uuid(),
  refueledAt: z.iso.datetime(),
  odometerKm: z.number().min(0).max(10000000),
  liters: z.number().positive().max(1000),
  pricePerLiter: z.number().positive().max(1000).nullable().default(null),
  totalPrice: z.number().positive().max(100000).nullable().default(null),
  fuelType: z.enum(["gasolina", "etanol", "diesel", "gnv", "eletrico", "outro"]),
  fullTank: z.boolean().default(false),
  stationName: text(120).default(""),
  notes: text(500).default(""),
});

export const fuelPredictionSchema = z.object({
  vehicleId: z.uuid(),
  destinationDistanceKm: z.number().min(0).max(100000),
  estimatedConsumptionKmL: z.number().positive().max(100).nullable().default(null),
  reserveLiters: z.number().min(0).max(200).default(5),
  estimatedFuelLiters: z.number().min(0).max(1000).nullable().default(null),
});

export const vehiclePatchSchema = z
  .object({
    brand: text(80).min(1, "Informe a marca."),
    model: text(100).min(1, "Informe o modelo."),
    year: z.number().int().min(1950).max(2100).nullable(),
    engine: text(80),
    fuelType: z.enum(["gasolina", "etanol", "flex", "diesel", "gnv", "eletrico", "hibrido"]),
    tankCapacity: z.number().positive().max(500),
    declaredCityKmL: z.number().positive().max(100).nullable(),
    declaredRoadKmL: z.number().positive().max(100).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Informe ao menos um campo para atualizar." });

export const refuelingPatchSchema = z
  .object({
    refueledAt: z.iso.datetime(),
    odometerKm: z.number().min(0).max(10000000),
    liters: z.number().positive().max(1000),
    pricePerLiter: z.number().positive().max(1000).nullable(),
    totalPrice: z.number().positive().max(100000).nullable(),
    fuelType: z.enum(["gasolina", "etanol", "diesel", "gnv", "eletrico", "outro"]),
    fullTank: z.boolean(),
    stationName: text(120),
    notes: text(500),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Informe ao menos um campo para atualizar." });
