import { eq } from "drizzle-orm";
import { db } from "@/db";
import { drives, incidents, places, shares, trips } from "@/db/schema";
import { requireUser } from "@/lib/server/auth";
import { handle } from "@/lib/server/http";

/** LGPD, art. 18: portabilidade dos dados em formato aberto. */
export const GET = handle(async () => {
  const user = await requireUser();
  const [p, t, i, d, s] = await Promise.all([
    db.select().from(places).where(eq(places.userId, user.id)),
    db.select().from(trips).where(eq(trips.userId, user.id)),
    db.select().from(incidents).where(eq(incidents.userId, user.id)),
    db.select().from(drives).where(eq(drives.userId, user.id)),
    db.select().from(shares).where(eq(shares.userId, user.id)),
  ]);
  const body = JSON.stringify(
    { exportadoEm: new Date().toISOString(), conta: user, lugares: p, viagens: t, alertas: i, conducao: d, compartilhamentos: s },
    null,
    2,
  );
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="nexus-gps-meus-dados.json"',
    },
  });
});
