import type { Metadata } from "next";
import PageShell from "@/components/PageShell";
import GoogleMapsSearch from "@/components/GoogleMapsSearch";

export const metadata: Metadata = { title: "Pesquisa de locais OSM" };

export default function GoogleMapsPage() {
  return (
    <PageShell title="Pesquisa de locais">
      <p className="mb-5 max-w-2xl text-muted">
        Encontre estabelecimentos, serviços e pontos de interesse usando dados colaborativos do OpenStreetMap, sem chave de API comercial.
      </p>
      <GoogleMapsSearch />
    </PageShell>
  );
}
