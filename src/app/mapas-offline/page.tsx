import OfflineCatalogPanel from "@/components/OfflineCatalogPanel";
import PwaInstallButton from "@/components/PwaInstallButton";

export default function OfflineMapsPage() {
  return (
    <main className="min-h-dvh overflow-y-auto bg-night text-ink">
      <div className="mx-auto w-full max-w-3xl px-5 pt-6">
        <PwaInstallButton />
      </div>
      <OfflineCatalogPanel />
    </main>
  );
}
