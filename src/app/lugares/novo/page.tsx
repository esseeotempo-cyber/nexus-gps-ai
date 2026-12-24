import type { Metadata } from "next";
import PlaceForm from "@/components/PlaceForm";
import PageShell from "@/components/PageShell";
import { pageUser } from "@/lib/server/guard";

export const metadata: Metadata = { title: "Novo lugar" };

export default async function Page() {
  await pageUser("/lugares/novo");
  return (
    <PageShell title="Novo lugar" back={{ href: "/lugares", label: "Lugares" }}>
      <PlaceForm />
    </PageShell>
  );
}
