import { z } from "zod";

const UA = "NexusGPS-AI/1.0 (navegacao; dados OpenStreetMap)";

type Entry = { until: number; value: unknown };
const cache = new Map<string, Entry>();

export class UpstreamError extends Error {}

export async function fetchJson<T>(
  url: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; timeout?: number; ttl?: number } = {},
): Promise<T> {
  const key = `${url}|${opts.body ? JSON.stringify(opts.body) : ""}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value as T;

  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? (opts.body ? "POST" : "GET"),
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
        ...opts.headers,
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeout ?? 12000),
      cache: "no-store",
    });
  } catch {
    throw new UpstreamError(`Sem resposta de ${new URL(url).host}`);
  }
  if (!res.ok) {
    // Inclui o motivo do provedor (sem segredos) para diagnóstico nos logs.
    const detail = (await res.text().catch(() => "")).slice(0, 300).replace(/\s+/g, " ").trim();
    throw new UpstreamError(`${new URL(url).host} respondeu ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  const value = (await res.json()) as T;
  if (opts.ttl) {
    if (cache.size > 400) {
      for (const k of cache.keys()) {
        cache.delete(k);
        if (cache.size <= 300) break;
      }
    }
    cache.set(key, { until: Date.now() + opts.ttl * 1000, value });
  }
  return value;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const buckets = new Map<string, { count: number; reset: number }>();

/** Limite simples em memória por IP e finalidade. */
export function rateLimit(req: Request, scope: string, max: number, windowS = 60) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const key = `${scope}:${ip}`;
  const now = Date.now();
  if (buckets.size > 5000) for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
  const bucket = buckets.get(key);
  if (!bucket || bucket.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowS * 1000 });
    return;
  }
  if (++bucket.count > max) throw new HttpError(429, "Muitas solicitações. Aguarde um instante e tente de novo.");
}

/**
 * Exige um cabeçalho próprio nas escritas. Sites de terceiros não conseguem
 * enviá-lo sem CORS, o que bloqueia CSRF mesmo com o app dentro de um iframe.
 */
export function assertSameApp(req: Request) {
  if (req.headers.get("x-nexus-app") !== "1") throw new HttpError(403, "Origem não autorizada.");
}

export async function readBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Corpo da solicitação inválido.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Dados inválidos.");
  return parsed.data;
}

/** Converte erros conhecidos em respostas JSON legíveis. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
      if (err instanceof UpstreamError) return Response.json({ error: err.message }, { status: 502 });
      console.error(err);
      return Response.json({ error: "Falha inesperada no servidor." }, { status: 500 });
    }
  };
}

export const latSchema = z.number({ message: "Latitude inválida." }).min(-90).max(90);
export const lngSchema = z.number({ message: "Longitude inválida." }).min(-180).max(180);
export const uuidSchema = z.uuid();
