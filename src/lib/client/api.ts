/** Chamada JSON com o cabeçalho anti-CSRF e mensagens de erro prontas para a tela. */
export async function api<T>(url: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      headers: { "x-nexus-app": "1", ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new Error("Sem conexão com o servidor. Verifique sua internet.");
  }
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(data?.error ?? "Não foi possível concluir. Tente de novo.");
  return data as T;
}

export const errorText = (err: unknown) => (err instanceof Error ? err.message : "Algo deu errado.");
