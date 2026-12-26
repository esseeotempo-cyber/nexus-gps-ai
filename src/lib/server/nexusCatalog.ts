import { timingSafeEqual } from "node:crypto";
import type { OfflineCatalog, OfflinePackage } from "@/lib/catalog";

export function authorizeNexusAdmin(request: Request): Response | null {
  const expected = process.env.NEXUS_ADMIN_TOKEN;
  if (!expected) return Response.json({ error: "NEXUS_ADMIN_TOKEN não configurado no servidor." }, { status: 503 });
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  const valid = a.length === b.length && timingSafeEqual(a, b);
  return valid ? null : Response.json({ error: "Token administrativo inválido." }, { status: 401 });
}

export async function validatePackageUrls(catalog: OfflineCatalog, appOrigin: string) {
  const results: Array<{ packageId: string; kind: string; url: string; status: "ok" | "error"; message: string }> = [];
  for (const pkg of catalog.packages) {
    for (const [kind, file] of Object.entries(pkg.files)) {
      if (!file) continue;
      results.push(await validateFile(pkg, kind, file.url, file.sizeBytes, appOrigin));
    }
  }
  return results;
}

async function validateFile(pkg: OfflinePackage, kind: string, url: string, sizeBytes: number, appOrigin: string) {
  const base = { packageId: pkg.id, kind, url };
  try {
    const parsed = new URL(url, appOrigin);
    const localAsset = url.startsWith("/") && parsed.origin === appOrigin;
    if ((!localAsset && parsed.protocol !== "https:") || ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname)) {
      return { ...base, status: "error" as const, message: "URL precisa ser HTTPS e pública." };
    }
    const headers = { Origin: appOrigin };
    const head = await fetch(parsed, { method: "HEAD", headers, signal: AbortSignal.timeout(8000), redirect: "error" });
    if (head.status !== 200) return { ...base, status: "error" as const, message: `HEAD respondeu ${head.status}; esperado 200.` };
    const cors = head.headers.get("access-control-allow-origin");
    if (!localAsset && cors !== "*" && cors !== appOrigin) return { ...base, status: "error" as const, message: "CDN não permite CORS para o app." };
    const range = await fetch(parsed, { headers: { ...headers, Range: "bytes=0-0" }, signal: AbortSignal.timeout(8000), redirect: "error" });
    if (range.status !== 206) return { ...base, status: "error" as const, message: `Range respondeu ${range.status}; esperado 206.` };
    const contentRange = range.headers.get("content-range") ?? "";
    const total = Number(contentRange.split("/").at(-1));
    if (!contentRange.startsWith("bytes 0-0/") || total !== sizeBytes) {
      return { ...base, status: "error" as const, message: "Content-Range ou tamanho não confere com o catálogo." };
    }
    const rangeCors = range.headers.get("access-control-allow-origin");
    if (!localAsset && rangeCors !== "*" && rangeCors !== appOrigin) return { ...base, status: "error" as const, message: "Resposta Range não permite CORS para o app." };
    await range.body?.cancel();
    return { ...base, status: "ok" as const, message: localAsset ? "Arquivo local, 200 e Range 206 confirmados (CORS não se aplica na mesma origem)." : "HTTPS, 200, Range 206 e CORS confirmados." };
  } catch (error) {
    return { ...base, status: "error" as const, message: error instanceof Error ? error.message : "Falha ao validar URL." };
  }
}

