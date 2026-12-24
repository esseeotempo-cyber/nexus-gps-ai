import type { Metadata } from "next";
import IncidentForm from "@/components/IncidentForm";
import PageShell from "@/components/PageShell";
import { pageUser } from "@/lib/server/guard";

export const metadata: Metadata = { title: "Novo alerta" };

export default async function Page() {
  await pageUser("/alertas/novo");
  return (
    <PageShell title="Novo alerta" back={{ href: "/alertas", label: "Alertas" }}>
      <IncidentForm />
    </PageShell>
  );
}
