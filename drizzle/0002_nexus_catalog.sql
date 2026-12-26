CREATE TABLE IF NOT EXISTS nexus_catalog (
  id text PRIMARY KEY,
  manifest jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
