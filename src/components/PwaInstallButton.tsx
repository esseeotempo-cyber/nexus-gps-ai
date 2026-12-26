"use client";

import { useEffect, useState } from "react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export default function PwaInstallButton() {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
      setMessage("NEXUS GPS AI instalado neste aparelho.");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    if (window.matchMedia("(display-mode: standalone)").matches) setInstalled(true);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = async () => {
    if (!promptEvent) {
      setMessage("No Chrome do Android: abra o menu ⋮ e escolha 'Instalar app' ou 'Adicionar à tela inicial'.");
      return;
    }
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    setPromptEvent(null);
    setMessage(choice.outcome === "accepted" ? "Instalação solicitada." : "Instalação não concluída. Você pode tentar novamente pelo menu do navegador.");
  };

  return (
    <div className="rounded-2xl border border-edge bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">Instalar NEXUS no celular</h2>
          <p className="mt-1 text-sm text-muted">Adicione o aplicativo à tela inicial para abrir em modo de app.</p>
        </div>
        <button type="button" className="btn-primary min-h-10" onClick={() => void install()} disabled={installed}>
          {installed ? "Aplicativo instalado" : "Instalar aplicativo"}
        </button>
      </div>
      {message && <p role="status" className="mt-3 text-sm text-muted">{message}</p>}
    </div>
  );
}
