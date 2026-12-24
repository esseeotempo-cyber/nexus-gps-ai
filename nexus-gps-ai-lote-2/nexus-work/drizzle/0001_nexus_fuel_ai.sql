CREATE TABLE IF NOT EXISTS "vehicles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "brand" text NOT NULL,
  "model" text NOT NULL,
  "year" integer,
  "engine" text NOT NULL DEFAULT '',
  "fuel_type" text NOT NULL,
  "tank_capacity" double precision NOT NULL,
  "declared_city_km_l" double precision,
  "declared_road_km_l" double precision,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "vehicles_user_idx" ON "vehicles" ("user_id");

CREATE TABLE IF NOT EXISTS "refueling_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "vehicle_id" uuid NOT NULL REFERENCES "vehicles"("id") ON DELETE CASCADE,
  "refueled_at" timestamptz NOT NULL,
  "odometer_km" double precision NOT NULL,
  "liters" double precision NOT NULL,
  "price_per_liter" double precision,
  "total_price" double precision,
  "fuel_type" text NOT NULL,
  "full_tank" boolean NOT NULL DEFAULT false,
  "station_name" text NOT NULL DEFAULT '',
  "notes" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "refueling_user_vehicle_idx" ON "refueling_records" ("user_id", "vehicle_id");
CREATE INDEX IF NOT EXISTS "refueling_vehicle_date_idx" ON "refueling_records" ("vehicle_id", "refueled_at");
