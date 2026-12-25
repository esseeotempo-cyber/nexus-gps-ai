import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const isNextBuild = process.env.NEXT_PHASE === "phase-production-build";
const configuredDatabaseUrl = process.env.DATABASE_URL;

// Next.js may import server modules while collecting route metadata during
// production builds. Keep that import from failing when build-time secrets
// are intentionally unavailable; the placeholder must never be used at runtime.
if (!configuredDatabaseUrl && !isNextBuild) {
  throw new Error("DATABASE_URL is required at runtime");
}

const databaseUrl =
  configuredDatabaseUrl ??
  "postgresql://build:build@127.0.0.1:1/nexus_build_placeholder";

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

export const db = drizzle(pool);
