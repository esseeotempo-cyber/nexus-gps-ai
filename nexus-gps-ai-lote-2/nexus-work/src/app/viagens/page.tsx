import { asc, eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import Empty from "@/components/Empty";
import LocalTime from "@/components/LocalTime";
import PageShell from "@/components/PageShell";
import { db } from "@/db";
import { trips } from "@/db/schema";
import { pageUser } from "@/lib/server/guard";

export const metadata: Metadata = { title: "Viagens" };

const short = (s: string) => s.split(",")[0];

export default async function TripsPage() {
  const user = await pageUser("/viagens");
  const rows = await db.select().from(trips).where(eq(trips.userId, user.id)).orderBy(sql`${trips.departAt} asc nulls last`, asc(trips.title));
  return (
    <PageShell title="Viagens" action={rows.length ? { href: "/viagens/novo", label: "Nova viagem" } : undefined}>
      {!rows.length ? (
        <Empty title="Nenhuma viagem planejada" text="Guarde origem, destino, horário de saída e preferências. Na hora de sair, a rota é calculada com os alertas do momento." href="/viagens/novo" label="Planejar viagem" />
      ) : (
        <ul className="divide-y divide-edge/70 border-y border-edge/70">
          {rows.map((t) => {
            const q = new URLSearchParams({ from: `${t.originLat},${t.originLng}`, fromName: short(t.originName), to: `${t.destLat},${t.destLng}`, name: short(t.destName) });
            if (t.avoidTolls) q.set("tolls", "0");
            if (t.avoidHighways) q.set("highways", "0");
            const prefs = [t.avoidTolls && "sem pedágio", t.avoidHighways && "sem rodovias"].filter(Boolean).join(", ");
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                <div className="min-w-0 flex-1 basis-64">
                  <h2 className="text-xl font-bold">{t.title}</h2>
                  <p>
                    {short(t.originName)} até {short(t.destName)}
                  </p>
                  <p className="text-muted">
                    {t.departAt ? <LocalTime iso={t.departAt.toISOString()} /> : "Sem data definida"}
                    {prefs && ` · ${prefs}`}
                  </p>
                  {t.notes && <p className="mt-1">{t.notes}</p>}
                </div>
                <div className="flex gap-2">
                  <Link href={`/?${q}`} className="btn-primary" aria-label={`Ver rota de ${t.title}`}>
                    Rota
                  </Link>
                  <Link href={`/viagens/${t.id}`} className="btn-quiet" aria-label={`Editar ${t.title}`}>
                    Editar
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </PageShell>
  );
}
