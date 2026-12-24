import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import TripForm from "@/components/TripForm";
import PageShell from "@/components/PageShell";
import { db } from "@/db";
import { trips } from "@/db/schema";
import { pageUser } from "@/lib/server/guard";
import { uuidSchema } from "@/lib/server/http";

export const metadata: Metadata = { title: "Editar viagem" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await pageUser(`/viagens/${id}`);
  if (!uuidSchema.safeParse(id).success) notFound();
  const [row] = await db.select().from(trips).where(and(eq(trips.id, id), eq(trips.userId, user.id)));
  if (!row) notFound();
  return (
    <PageShell title="Editar viagem" back={{ href: "/viagens", label: "Viagens" }}>
      <TripForm trip={{ ...row, departAt: row.departAt?.toISOString() ?? null }} />
    </PageShell>
  );
}
