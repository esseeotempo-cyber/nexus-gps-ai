import type { Metadata } from "next";
import TripForm from "@/components/TripForm";
import PageShell from "@/components/PageShell";
import { pageUser } from "@/lib/server/guard";

export const metadata: Metadata = { title: "Nova viagem" };

export default async function Page() {
  await pageUser("/viagens/novo");
  return (
    <PageShell title="Nova viagem" back={{ href: "/viagens", label: "Viagens" }}>
      <TripForm />
    </PageShell>
  );
}
