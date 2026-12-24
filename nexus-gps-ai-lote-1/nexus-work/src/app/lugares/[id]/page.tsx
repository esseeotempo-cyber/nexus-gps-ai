import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PlaceForm from "@/components/PlaceForm";
import PageShell from "@/components/PageShell";
import { db } from "@/db";
import { places } from "@/db/schema";
import { pageUser } from "@/lib/server/guard";
import { uuidSchema } from "@/lib/server/http";

export const metadata: Metadata = { title: "Editar lugar" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await pageUser(`/lugares/${id}`);
  if (!uuidSchema.safeParse(id).success) notFound();
  const [row] = await db.select().from(places).where(and(eq(places.id, id), eq(places.userId, user.id)));
  if (!row) notFound();
  return (
    <PageShell title="Editar lugar" back={{ href: "/lugares", label: "Lugares" }}>
      <PlaceForm place={row} />
    </PageShell>
  );
}
