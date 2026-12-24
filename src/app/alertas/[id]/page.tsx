import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import IncidentForm from "@/components/IncidentForm";
import PageShell from "@/components/PageShell";
import { db } from "@/db";
import { incidents } from "@/db/schema";
import { pageUser } from "@/lib/server/guard";
import { uuidSchema } from "@/lib/server/http";

export const metadata: Metadata = { title: "Editar alerta" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await pageUser(`/alertas/${id}`);
  if (!uuidSchema.safeParse(id).success) notFound();
  const [row] = await db.select().from(incidents).where(and(eq(incidents.id, id), eq(incidents.userId, user.id)));
  if (!row) notFound();
  return (
    <PageShell title="Editar alerta" back={{ href: "/alertas", label: "Alertas" }}>
      <IncidentForm incident={row} />
    </PageShell>
  );
}
