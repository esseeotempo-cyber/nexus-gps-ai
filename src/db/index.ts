import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const configuredDatabaseUrl = process.env.DATABASE_URL;

// Keep the public navigation shell usable without a database. Database-backed
// actions remain unavailable until DATABASE_URL is configured; this local
// placeholder is lazy and must never be used for production data.
const databaseUrl =
  configuredDatabaseUrl ??
  "postgresql://nexus:nexus@127.0.0.1:1/nexus_unconfigured";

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
