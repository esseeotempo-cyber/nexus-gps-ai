import bundledCatalog from "../../../../public/catalog/manifest.json";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { nexusCatalog } from "@/db/schema";
import { catalogSchema, type OfflineCatalog } from "@/lib/catalog";

export const dynamic = "force-dynamic";

type CatalogCandidate = {
  manifest: OfflineCatalog;
  source: "bundled" | "database" | "panel";
};

export async function GET() {
  // A migrated database can contain an older catalog than the latest static
  // manifest. Never let that stale row shadow a newer GitHub-published catalog.
  const candidates: CatalogCandidate[] = [{
    manifest: catalogSchema.parse(bundledCatalog),
    source: "bundled",
  }];

  const endpoint = process.env.NEXUS_CATALOG_URL;
  const [databaseResult, panelResult] = await Promise.allSettled([
    process.env.DATABASE_URL
      ? db.select({ manifest: nexusCatalog.manifest })
          .from(nexusCatalog)
          .where(eq(nexusCatalog.id, "sul"))
      : Promise.resolve([]),
    endpoint
      ? (async () => {
          const url = new URL(endpoint);
          if (url.protocol !== "https:") throw new Error("O catálogo externo precisa usar HTTPS.");
          const response = await fetch(url, { signal: AbortSignal.timeout(6000), cache: "no-store" });
          if (!response.ok) throw new Error(`Catálogo respondeu ${response.status}.`);
          return response.json();
        })()
      : Promise.resolve(null),
  ]);

  if (databaseResult.status === "fulfilled") {
    const row = databaseResult.value[0];
    if (row) {
      const parsed = catalogSchema.safeParse(row.manifest);
      if (parsed.success) candidates.push({ manifest: parsed.data, source: "database" });
    }
  }

  if (panelResult.status === "fulfilled" && panelResult.value) {
    const parsed = catalogSchema.safeParse(panelResult.value);
    if (parsed.success) candidates.push({ manifest: parsed.data, source: "panel" });
  }

  // Compare publication timestamps, not version strings: catalog versions may
  // use different release-number formats. Stable order keeps bundled as fallback.
  candidates.sort((a, b) =>
    Date.parse(b.manifest.updatedAt) - Date.parse(a.manifest.updatedAt)
  );
  const newest = candidates[0];

  return Response.json(newest.manifest, {
    headers: {
      "Cache-Control": "no-store",
      "X-Nexus-Catalog-Source": newest.source,
      "X-Nexus-Catalog-Version": newest.manifest.catalogVersion,
    },
  });
}
