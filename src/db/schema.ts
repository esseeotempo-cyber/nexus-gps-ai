import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { Settings } from "@/lib/settings";
import type { OfflineCatalog } from "@/lib/catalog";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  settings: jsonb("settings").$type<Settings>().notNull(),
  // WhatsApp: o número só é associado depois que o próprio usuário envia o código.
  whatsappPhone: text("whatsapp_phone").unique(),
  whatsappCode: text("whatsapp_code").unique(),
  whatsappLat: doublePrecision("whatsapp_lat"),
  whatsappLng: doublePrecision("whatsapp_lng"),
  createdAt: createdAt(),
});


export const vehicles = pgTable(
  "vehicles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    brand: text("brand").notNull(),
    model: text("model").notNull(),
    year: integer("year"),
    engine: text("engine").notNull().default(""),
    fuelType: text("fuel_type").notNull(),
    tankCapacity: doublePrecision("tank_capacity").notNull(),
    declaredCityKmL: doublePrecision("declared_city_km_l"),
    declaredRoadKmL: doublePrecision("declared_road_km_l"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("vehicles_user_idx").on(t.userId)],
);

export const refuelingRecords = pgTable(
  "refueling_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
    refueledAt: timestamp("refueled_at", { withTimezone: true }).notNull(),
    odometerKm: doublePrecision("odometer_km").notNull(),
    liters: doublePrecision("liters").notNull(),
    pricePerLiter: doublePrecision("price_per_liter"),
    totalPrice: doublePrecision("total_price"),
    fuelType: text("fuel_type").notNull(),
    fullTank: boolean("full_tank").notNull().default(false),
    stationName: text("station_name").notNull().default(""),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("refueling_user_vehicle_idx").on(t.userId, t.vehicleId), index("refueling_vehicle_date_idx").on(t.vehicleId, t.refueledAt)],
);

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const places = pgTable(
  "places",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull(),
    address: text("address").notNull().default(""),
    notes: text("notes").notNull().default(""),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("places_user_idx").on(t.userId)],
);

export const trips = pgTable(
  "trips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    originName: text("origin_name").notNull(),
    originLat: doublePrecision("origin_lat").notNull(),
    originLng: doublePrecision("origin_lng").notNull(),
    destName: text("dest_name").notNull(),
    destLat: doublePrecision("dest_lat").notNull(),
    destLng: doublePrecision("dest_lng").notNull(),
    departAt: timestamp("depart_at", { withTimezone: true }),
    avoidTolls: boolean("avoid_tolls").notNull().default(false),
    avoidHighways: boolean("avoid_highways").notNull().default(false),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("trips_user_idx").on(t.userId)],
);

export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    severity: integer("severity").notNull().default(2),
    description: text("description").notNull().default(""),
    address: text("address").notNull().default(""),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("incidents_geo_idx").on(t.lat, t.lng),
    index("incidents_user_idx").on(t.userId),
  ],
);

/** Resumo agregado de condução. Nunca guarda o traçado percorrido. */
export const drives = pgTable(
  "drives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    destName: text("dest_name").notNull(),
    distanceM: integer("distance_m").notNull(),
    durationS: integer("duration_s").notNull(),
    overspeedPct: integer("overspeed_pct").notNull().default(0),
    hardBrakes: integer("hard_brakes").notNull().default(0),
    reroutes: integer("reroutes").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("drives_user_idx").on(t.userId)],
);

export const shares = pgTable(
  "shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    destName: text("dest_name").notNull(),
    destLat: doublePrecision("dest_lat").notNull(),
    destLng: doublePrecision("dest_lng").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    remainingM: integer("remaining_m").notNull(),
    eta: timestamp("eta", { withTimezone: true }).notNull(),
    simulated: boolean("simulated").notNull().default(false),
    arrived: boolean("arrived").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("shares_user_idx").on(t.userId)],
);

/** Latest published OSM package manifest; package binaries live on a CDN. */
export const nexusCatalog = pgTable("nexus_catalog", {
  id: text("id").primaryKey(),
  manifest: jsonb("manifest").$type<OfflineCatalog>().notNull(),
  updatedAt: updatedAt(),
});
