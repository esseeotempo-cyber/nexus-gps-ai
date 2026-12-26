import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { nexusCatalog } from "@/db/schema";
import { catalogSchema } from "@/lib/catalog";
import { authorizeNexusAdmin, validatePackageUrls } from "@/lib/server/nexusCatalog";
import bundledCatalog from "../../../../../public/catalog/manifest.json";

export const dynamic = "force-dynamic";

export async function GET() {
  if (process.env.DATABASE_URL) {
    try {
      const [published] = await db.select({ manifest: nexusCatalog.manifest }).from(nexusCatalog).where(eq(nexusCatalog.id, "sul"));
      const parsed = published ? catalogSchema.safeParse(published.manifest) : null;
      if (parsed?.success) return Response.json(parsed.data, { headers: { "Cache-Control": "no-store", "X-Nexus-Catalog-Source": "database" } });
    } catch {
      // Return the bundled catalogue until the storage table exists or the database recovers.
    }
  }
  return Response.json(catalogSchema.parse(bundledCatalog), { headers: { "Cache-Control": "no-store", "X-Nexus-Catalog-Source": "bundled" } });
}

export async function POST(request: Request) {
  const denied = authorizeNexusAdmin(request);
  if (denied) return denied;
  if (!process.env.DATABASE_URL) return Response.json({ error: "Configure DATABASE_URL para publicar o catálogo." }, { status: 503 });
  try {
    const catalog = catalogSchema.parse(await request.json());
    const appOrigin = process.env.APP_URL ? new URL(process.env.APP_URL).origin : new URL(request.url).origin;
    const results = await validatePackageUrls(catalog, appOrigin);
    if (results.some((result) => result.status !== "ok")) return Response.json({ error: "Há arquivos sem HTTPS, CORS ou suporte a Range.", results }, { status: 422 });
    await db.execute(sql`CREATE TABLE IF NOT EXISTS nexus_catalog (id text PRIMARY KEY, manifest jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
    const [published] = await db.insert(nexusCatalog).values({ id: "sul", manifest: catalog }).onConflictDoUpdate({ target: nexusCatalog.id, set: { manifest: catalog, updatedAt: new Date() } }).returning({ updatedAt: nexusCatalog.updatedAt });
    return Response.json({ status: "published", catalogVersion: catalog.catalogVersion, updatedAt: published.updatedAt }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Falha ao publicar catálogo." }, { status: 400 });
  }
}
