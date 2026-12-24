import { asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import Empty from "@/components/Empty";
import PageShell from "@/components/PageShell";
import { db } from "@/db";
import { places } from "@/db/schema";
import { PLACE_CATEGORIES } from "@/lib/format";
import { pageUser } from "@/lib/server/guard";

export const metadata: Metadata = { title: "Lugares" };

export default async function PlacesPage() {
  const user = await pageUser("/lugares");
  const rows = await db.select().from(places).where(eq(places.userId, user.id)).orderBy(asc(places.name));
  return (
    <PageShell title="Lugares" action={rows.length ? { href: "/lugares/novo", label: "Novo lugar" } : undefined}>
      {!rows.length ? (
        <Empty title="Nenhum lugar salvo" text="Salve casa, trabalho e destinos frequentes para traçar rotas com um toque ou por voz." href="/lugares/novo" label="Salvar o primeiro lugar" />
      ) : (
        <ul className="divide-y divide-edge/70 border-y border-edge/70">
          {rows.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
              <div className="min-w-0 flex-1 basis-64">
                <h2 className="text-xl font-bold">{p.name}</h2>
                <p className="text-muted">{[PLACE_CATEGORIES[p.category], p.address].filter(Boolean).join(" · ")}</p>
                {p.notes && <p className="mt-1">{p.notes}</p>}
              </div>
              <div className="flex gap-2">
                <Link href={`/?to=${p.lat},${p.lng}&name=${encodeURIComponent(p.name)}`} className="btn-primary" aria-label={`Traçar rota para ${p.name}`}>
                  Rota
                </Link>
                <Link href={`/lugares/${p.id}`} className="btn-quiet" aria-label={`Editar ${p.name}`}>
                  Editar
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
