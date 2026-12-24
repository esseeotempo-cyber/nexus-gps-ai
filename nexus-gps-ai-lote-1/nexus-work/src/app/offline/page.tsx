export default function OfflinePage() {
  return (
    <main className="grid min-h-dvh place-content-center gap-3 px-6 text-center">
      <h1 className="text-3xl font-bold">Sem conexão</h1>
      <p className="max-w-sm text-lg text-muted">O NEXUS GPS precisa da internet para carregar mapas e calcular rotas. Assim que o sinal voltar, recarregue a página.</p>
    </main>
  );
}
