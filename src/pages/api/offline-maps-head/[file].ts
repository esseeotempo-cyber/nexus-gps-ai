import type { NextApiRequest, NextApiResponse } from "next";
import { RELEASE_ASSET, RELEASE_BASE } from "@/lib/offlineRelease";

const TIMEOUT_MS = 15_000;

/**
 * HEAD de /api/offline-maps/[file] (ver src/proxy.ts). O tamanho total vem do
 * Content-Range de um GET de 1 byte, sem baixar o arquivo.
 */
export default async function handler(request: NextApiRequest, response: NextApiResponse) {
  if (request.method !== "HEAD") return void response.setHeader("Allow", "HEAD").status(405).end();
  const { file } = request.query;
  if (typeof file !== "string" || !RELEASE_ASSET.test(file)) return void response.status(404).end();

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    // A variável existe para os testes apontarem a um servidor local.
    const upstream = await fetch(`${process.env.OFFLINE_MAPS_RELEASE_BASE || RELEASE_BASE}${file}`, {
      headers: { "Accept-Encoding": "identity", Range: "bytes=0-0" }, cache: "no-store", signal: timeout,
    });
    await upstream.body?.cancel();
    const total = /^bytes 0-0\/([1-9]\d*)$/.exec(upstream.headers.get("Content-Range") ?? "")?.[1];
    if (upstream.status !== 206 || !total) return void response.status(upstream.status === 404 ? 404 : 502).end();
    response.writeHead(200, {
      "Content-Type": "application/octet-stream", "Content-Length": total,
      "Accept-Ranges": "bytes", "Cache-Control": "no-store",
    }).end();
  } catch {
    response.status(timeout.aborted ? 504 : 502).end();
  }
}
