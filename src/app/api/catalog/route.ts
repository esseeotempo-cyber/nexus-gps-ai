import bundledCatalog from "../../../../public/catalog/manifest.json";
import { catalogSchema } from "@/lib/catalog";

export const dynamic = "force-dynamic";

export async function GET() {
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
