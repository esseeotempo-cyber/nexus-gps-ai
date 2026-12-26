CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "password_hash" text NOT NULL,
  "settings" jsonb NOT NULL,
  "whatsapp_phone" text UNIQUE,
  "whatsapp_code" text UNIQUE,
  "whatsapp_lat" double precision,
  "whatsapp_lng" double precision,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "sessions" (
  "token_hash" text PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "sessions_user_idx" ON "sessions" ("user_id");

CREATE TABLE IF NOT EXISTS "places" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "category" text NOT NULL,
  "address" text NOT NULL DEFAULT '',
  "notes" text NOT NULL DEFAULT '',
  "lat" double precision NOT NULL,
  "lng" double precision NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "places_user_idx" ON "places" ("user_id");

CREATE TABLE IF NOT EXISTS "trips" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "origin_name" text NOT NULL,
  "origin_lat" double precision NOT NULL,
  "origin_lng" double precision NOT NULL,
  "dest_name" text NOT NULL,
  "dest_lat" double precision NOT NULL,
  "dest_lng" double precision NOT NULL,
  "depart_at" timestamptz,
  "avoid_tolls" boolean NOT NULL DEFAULT false,
  "avoid_highways" boolean NOT NULL DEFAULT false,
  "notes" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "trips_user_idx" ON "trips" ("user_id");

CREATE TABLE IF NOT EXISTS "incidents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "type" text NOT NULL,
  "severity" integer NOT NULL DEFAULT 2,
  "description" text NOT NULL DEFAULT '',
  "address" text NOT NULL DEFAULT '',
  "lat" double precision NOT NULL,
  "lng" double precision NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "incidents_geo_idx" ON "incidents" ("lat", "lng");
CREATE INDEX IF NOT EXISTS "incidents_user_idx" ON "incidents" ("user_id");

CREATE TABLE IF NOT EXISTS "drives" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "dest_name" text NOT NULL,
  "distance_m" integer NOT NULL,
  "duration_s" integer NOT NULL,
  "overspeed_pct" integer NOT NULL DEFAULT 0,
  "hard_brakes" integer NOT NULL DEFAULT 0,
  "reroutes" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "drives_user_idx" ON "drives" ("user_id");

CREATE TABLE IF NOT EXISTS "shares" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "token" text NOT NULL UNIQUE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "dest_name" text NOT NULL,
  "dest_lat" double precision NOT NULL,
  "dest_lng" double precision NOT NULL,
  "lat" double precision NOT NULL,
  "lng" double precision NOT NULL,
  "remaining_m" integer NOT NULL,
  "eta" timestamptz NOT NULL,
  "simulated" boolean NOT NULL DEFAULT false,
  "arrived" boolean NOT NULL DEFAULT false,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "shares_user_idx" ON "shares" ("user_id");
