import bundledCatalog from "../../../../public/catalog/manifest.json";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { nexusCatalog } from "@/db/schema";
import { catalogSchema } from "@/lib/catalog";

export const dynamic = "force-dynamic";

export async function GET() {
  if (process.env.DATABASE_URL) {
    try {
      const [published] = await db.select({ manifest: nexusCatalog.manifest }).from(nexusCatalog).where(eq(nexusCatalog.id, "sul"));
      if (published) {
        const parsed = catalogSchema.safeParse(published.manifest);
        if (parsed.success) return Response.json(parsed.data, { headers: { "Cache-Control": "no-store", "X-Nexus-Catalog-Source": "database" } });
      }
    } catch {
      // The bundled manifest remains available during database outages or before migration.
    }
  }
  const endpoint = process.env.NEXUS_CATALOG_URL;
  if (endpoint) {
    try {
      const url = new URL(endpoint);
      if (url.protocol !== "https:") throw new Error("O catálogo externo precisa usar HTTPS.");
      const response = await fetch(url, { signal: AbortSignal.timeout(6000), cache: "no-store" });
      if (!response.ok) throw new Error(`Catálogo respondeu ${response.status}.`);
      const parsed = catalogSchema.safeParse(await response.json());
      if (parsed.success) {
        return Response.json(parsed.data, {
          headers: { "Cache-Control": "no-store", "X-Nexus-Catalog-Source": "panel" },
        });
      }
    } catch {
      // O arquivo local descreve o catálogo disponível quando o painel ou a rede falham.
    }
  }

  return Response.json(catalogSchema.parse(bundledCatalog), {
    headers: { "Cache-Control": "no-store", "X-Nexus-Catalog-Source": "bundled" },
  });
}
