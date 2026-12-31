export const dynamic = "force-dynamic";

/** Healthcheck detalhado (auditoria P2): app, banco e provedores, sem segredos. */
export async function GET() {
  const checks: Record<string, string> = { app: "ok" };
  checks.database = process.env.DATABASE_URL ? "configurado" : "nao-configurado";
  checks.ai = process.env.AI_API_KEY && process.env.AI_MODEL ? "configurado" : "modo-local";
  checks.traffic = process.env.TOMTOM_API_KEY || process.env["Tom tom apik"] ? "configurado" : "nao-configurado";
  return Response.json({ ok: true, checks, time: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
}
