import OfflineCatalogPanel from "@/components/OfflineCatalogPanel";

export default function OfflinePage() {
  return (
    <main className="min-h-dvh bg-night text-ink">
      <OfflineCatalogPanel />
      <p className="mx-auto max-w-3xl px-5 pb-8 text-sm text-muted">
        Planejamento de rota, clima e trânsito ao vivo ainda precisam de conexão e serviços externos.
      </p>
    </main>
  );
}
