import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-content-center gap-4 px-6 text-center">
      <h1 className="text-3xl font-bold">Fora do mapa</h1>
      <p className="text-lg text-muted">Esta página não existe ou o item foi excluído.</p>
      <Link href="/" className="btn-primary mx-auto">
        Voltar ao mapa
      </Link>
    </main>
  );
}
