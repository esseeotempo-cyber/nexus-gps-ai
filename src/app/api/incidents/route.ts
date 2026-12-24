import { and, count, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { incidents } from "@/db/schema";
import { incidentSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, latSchema, lngSchema, rateLimit, readBody } from "@/lib/server/http";
import { bboxOf, incidentsIn } from "@/lib/server/traffic";

/** Alertas ativos em torno de um ponto (fontes oficiais conectadas + comunidade). */
export const GET = handle(async (req: Request) => {
  rateLimit(req, "incidents", 60);
  const q = new URL(req.url).searchParams;
  const lat = latSchema.safeParse(Number(q.get("lat")));
  const lng = lngSchema.safeParse(Number(q.get("lng")));
  if (!lat.success || !lng.success) throw new HttpError(400, "Informe lat e lng.");
  return Response.json(await incidentsIn([bboxOf([[lng.data, lat.data]], 0.25)]));
});

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  rateLimit(req, "report", 12, 600);
  const user = await requireUser();
  const { hours, ...body } = await readBody(req, incidentSchema);
  const [{ active }] = await db
    .select({ active: count() })
    .from(incidents)
    .where(and(eq(incidents.userId, user.id), gt(incidents.expiresAt, new Date())));
  if (active >= 50) throw new HttpError(429, "Você já tem 50 alertas ativos. Encerre algum antes de criar outro.");
  const [row] = await db
    .insert(incidents)
    .values({ ...body, userId: user.id, expiresAt: new Date(Date.now() + hours * 36e5) })
    .returning();
  return Response.json(row, { status: 201 });
});
