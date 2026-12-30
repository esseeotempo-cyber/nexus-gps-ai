import { RELEASE_ASSET, RELEASE_BASE } from "@/lib/offlineRelease";

export const dynamic = "force-dynamic";

/** Prazo para a release responder; o corpo em streaming não é limitado. */
const HEADERS_TIMEOUT_MS = 15_000;

type Context = { params: Promise<{ file: string }> };

/** Repassa em streaming um PMTiles da release, com Range para retomar downloads. */
async function forward(method: "GET" | "HEAD", request: Request, { params }: Context) {
  const { file } = await params;
  if (!RELEASE_ASSET.test(file)) return Response.json({ error: "Mapa desconhecido." }, { status: 404 });

  const headers = new Headers({ "Accept-Encoding": "identity" });
  const range = method === "GET" ? request.headers.get("Range") : null;
  // Unidades desconhecidas são ignoradas (RFC 9110). Em "bytes" só passa um intervalo
  // com início: o armazenamento da release não atende sufixos nem múltiplos, e ignorá-los
  // mandaria o arquivo inteiro.
  if (range?.startsWith("bytes=")) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match || (match[2] && Number(match[2]) < Number(match[1]))) {
      return new Response(null, { status: 416, headers: { "Accept-Ranges": "bytes" } });
    }
    headers.set("Range", range);
  }

  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), HEADERS_TIMEOUT_MS);
  let upstream: Response;
  try {
    // A variável existe para os testes apontarem a um servidor local.
    upstream = await fetch(`${process.env.OFFLINE_MAPS_RELEASE_BASE || RELEASE_BASE}${file}`, {
      method, headers, cache: "no-store", signal: AbortSignal.any([request.signal, timeout.signal]),
    });
  } catch {
    return Response.json({ error: "Não foi possível acessar o arquivo do mapa." }, { status: timeout.signal.aborted ? 504 : 502 });
  } finally {
    clearTimeout(timer);
  }
  if (![200, 206, 416].includes(upstream.status)) {
    await upstream.body?.cancel();
    return Response.json({ error: "O arquivo do mapa não está disponível." }, { status: upstream.status === 404 ? 404 : 502 });
  }

  const reply = new Headers({ "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
  // No 416 o corpo é a página de erro do armazenamento: não é repassado.
  const unsatisfiable = upstream.status === 416;
  for (const name of unsatisfiable ? ["Content-Range"] : ["Content-Length", "Content-Range", "Accept-Ranges"]) {
    const value = upstream.headers.get(name);
    if (value) reply.set(name, value);
  }
  if (unsatisfiable) await upstream.body?.cancel();
  return new Response(unsatisfiable ? null : upstream.body, { status: upstream.status, headers: reply });
}

export const GET = (request: Request, context: Context) => forward("GET", request, context);
// Sem um HEAD próprio o Next.js executaria o GET e abriria o download na release.
export const HEAD = (request: Request, context: Context) => forward("HEAD", request, context);
