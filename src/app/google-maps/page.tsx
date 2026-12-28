import type { Metadata } from "next";
import PageShell from "@/components/PageShell";
import GoogleMapsSearch from "@/components/GoogleMapsSearch";

export const metadata: Metadata = { title: "Pesquisa Google Maps" };

export default function GoogleMapsPage() {
  return (
    <PageShell title="Google Maps">
      <p className="mb-5 max-w-2xl text-muted">
        Pesquise estabelecimentos e consulte endereço, telefone, site, avaliações e horários disponibilizados pelo Google.
      </p>
      <GoogleMapsSearch />
      <p className="mt-8 text-xs leading-relaxed text-muted">
        Os dados são fornecidos pela Google Places API. A disponibilidade dos campos varia por estabelecimento e está sujeita aos termos, limites e cobrança do Google. Resultados não são armazenados automaticamente no NEXUS.
      </p>
    </PageShell>
  );
}
