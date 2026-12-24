import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { drives } from "@/db/schema";

export async function recentDrives(userId: string) {
  return db.select().from(drives).where(eq(drives.userId, userId)).orderBy(desc(drives.createdAt)).limit(10);
}

/**
 * Navegação adaptativa: quem freia forte, passa do limite ou perde entradas com
 * frequência recebe as instruções mais cedo (até 40% de antecedência extra).
 */
export function learnedLead(rows: Awaited<ReturnType<typeof recentDrives>>): number {
  const km = rows.reduce((s, r) => s + r.distanceM, 0) / 1000;
  if (rows.length < 2 || km < 5) return 1;
  const over = rows.reduce((s, r) => s + r.overspeedPct * r.durationS, 0) / Math.max(1, rows.reduce((s, r) => s + r.durationS, 0));
  const brakes = (rows.reduce((s, r) => s + r.hardBrakes, 0) / km) * 10;
  const missed = rows.reduce((s, r) => s + r.reroutes, 0) / rows.length;
  return 1 + Math.min(0.4, over * 0.004 + brakes * 0.05 + missed * 0.06);
}
