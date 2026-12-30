import { NextResponse, type NextRequest } from "next/server";

/**
 * O Next.js remove o Content-Length das respostas do App Router (e do próprio proxy).
 * O HEAD dos mapas vai para uma rota do Pages Router, que preserva o cabeçalho.
 */
export function proxy(request: NextRequest) {
  if (request.method !== "HEAD") return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = url.pathname.replace("/api/offline-maps/", "/api/offline-maps-head/");
  return NextResponse.rewrite(url);
}

export const config = { matcher: "/api/offline-maps/:file" };
