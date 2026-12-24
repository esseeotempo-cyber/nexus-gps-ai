import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import Empty from "@/components/Empty";
import LocalTime from "@/components/LocalTime";
import PageShell from "@/components/PageShell";
import { db } from "@/db";
import { incidents } from "@/db/schema";
import { INCIDENT_LABELS, SEVERITY_LABELS } from "@/lib/format";
import { pageUser } from "@/lib/server/guard";
import type { IncidentType } from "@/lib/types";

export const metadata: Metadata = { title: "Alertas" };

export default async function IncidentsPage() {
  const user = await pageUser("/alertas");
  const rows = await db.select().from(incidents).where(eq(incidents.userId, user.id)).orderBy(desc(incidents.expiresAt)).limit(200);
  const now = new Date();
  return (
    <PageShell title="Alertas" action={rows.length ? { href: "/alertas/novo", label: "Novo alerta" } : undefined}>
      {!rows.length ? (
        <Empty title="Você ainda não registrou alertas" text="Um alerta ativo aparece no mapa de todos e pesa na escolha das rotas que passam por ele." href="/alertas/novo" label="Registrar alerta" />
      ) : (
        <>
          <p className="mb-4 text-muted">Seus registros. Os ativos aparecem no mapa de todos os motoristas.</p>
          <ul className="divide-y divide-edge/70 border-y border-edge/70">
            {rows.map((r) => {
              const active = r.expiresAt > now;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                  <div className={`min-w-0 flex-1 basis-64 ${active ? "" : "text-muted"}`}>
                    <h2 className="text-xl font-bold">{INCIDENT_LABELS[r.type as IncidentType]}</h2>
                    <p>{r.address}</p>
                    <p className="text-muted">
                      {SEVERITY_LABELS[r.severity]} · {active ? "ativo até" : "encerrado em"} <LocalTime iso={r.expiresAt.toISOString()} />
                    </p>
                    {r.description && <p className="mt-1">{r.description}</p>}
                  </div>
                  <Link href={`/alertas/${r.id}`} className="btn-quiet" aria-label={`Editar ${INCIDENT_LABELS[r.type as IncidentType]}`}>
                    Editar
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </PageShell>
  );
}
