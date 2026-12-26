import { catalogSchema } from "@/lib/catalog";
import { authorizeNexusAdmin, validatePackageUrls } from "@/lib/server/nexusCatalog";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = authorizeNexusAdmin(request);
  if (denied) return denied;
  try {
    const catalog = catalogSchema.parse(await request.json());
    const appOrigin = process.env.APP_URL ? new URL(process.env.APP_URL).origin : new URL(request.url).origin;
    const results = await validatePackageUrls(catalog, appOrigin);
    return Response.json({ results, valid: results.every((result) => result.status === "ok") });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Manifesto inválido." }, { status: 400 });
  }
}
