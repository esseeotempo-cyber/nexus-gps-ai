import { RELEASE_ASSET, RELEASE_BASE } from "@/lib/offlineRelease";

export const dynamic = "force-dynamic";

/** Repassa em streaming um PMTiles da release, com Range para retomar downloads. */
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!RELEASE_ASSET.test(file)) return Response.json({ error: "Mapa desconhecido." }, { status: 404 });

  const headers = new Headers({ "Accept-Encoding": "identity" });
  const range = request.headers.get("Range");
  if (range && /^bytes=\d+-\d*$/.test(range)) headers.set("Range", range);

  let upstream: Response;
  try {
    // A variável existe para os testes apontarem a um servidor local.
    upstream = await fetch(`${process.env.OFFLINE_MAPS_RELEASE_BASE || RELEASE_BASE}${file}`, {
      headers, cache: "no-store", signal: request.signal,
    });
  } catch {
    return Response.json({ error: "Não foi possível acessar o arquivo do mapa." }, { status: 502 });
  }
  if (![200, 206, 416].includes(upstream.status)) {
    await upstream.body?.cancel();
    return Response.json({ error: "O arquivo do mapa não está disponível." }, { status: upstream.status === 404 ? 404 : 502 });
  }

  const reply = new Headers({ "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
  for (const name of ["Content-Length", "Content-Range", "Accept-Ranges"]) {
    const value = upstream.headers.get(name);
    if (value) reply.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers: reply });
}
