import { sha256 } from "@noble/hashes/sha2.js";
import { downloadUrl } from "@/lib/offlineRelease";

/** Registro e arquivos dos pacotes offline (IndexedDB + OPFS). */
export type InstalledPackage = {
  id: string;
  version: string;
  sha256: string | null;
  mapTilesSha256?: string | null;
  mapTilesSize?: number | null;
  installedAt: number;
};

export type RemoteFile = { url: string; sizeBytes: number; sha256: string };

export const MAP_UPDATED_EVENT = "nexus-offline-map-updated";
/** A cada tantos bytes o arquivo é confirmado em disco, para a retomada não perder tudo. */
const COMMIT_BYTES = 64 * 1024 * 1024;

export const mapFileName = (hash: string) => `nexus-${hash.toLowerCase()}.pmtiles`;

export function supportsMapStorage() {
  return Boolean(navigator.storage?.getDirectory) &&
    typeof FileSystemFileHandle !== "undefined" && "createWritable" in FileSystemFileHandle.prototype;
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("nexus-offline", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("packages", { keyPath: "id" });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("packages", mode);
      const request = run(transaction.objectStore("packages"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const listInstalled = () => withStore<InstalledPackage[]>("readonly", (s) => s.getAll());
export const saveInstalled = (record: Omit<InstalledPackage, "installedAt">) =>
  withStore("readwrite", (s) => s.put({ ...record, installedAt: Date.now() }));
export const deleteInstalled = (id: string) => withStore("readwrite", (s) => s.delete(id));

/** Apaga mapas sem registro (versões antigas e downloads incompletos), preservando `keep`. */
export async function pruneMapFiles(keep: string[] = []) {
  if (!navigator.storage?.getDirectory) return;
  const used = new Set(keep.map(mapFileName));
  for (const record of await listInstalled()) {
    if (record.mapTilesSha256) used.add(mapFileName(record.mapTilesSha256));
  }
  const root = await navigator.storage.getDirectory() as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
  const stale: string[] = [];
  for await (const name of root.keys()) {
    if (/^nexus-[a-f\d]{64}\.pmtiles$/.test(name) && !used.has(name)) stale.push(name);
  }
  for (const name of stale) await root.removeEntry(name).catch(() => {});
}

export async function partialSize(hash: string): Promise<number> {
  try {
    const root = await navigator.storage.getDirectory();
    return (await (await root.getFileHandle(mapFileName(hash))).getFile()).size;
  } catch {
    return 0;
  }
}

/**
 * Baixa um PMTiles direto para o OPFS, sem manter o arquivo na memória.
 * Retoma com HTTP Range a partir do que já foi gravado e confere o SHA-256 no fim.
 * Quem chama só deve registrar o pacote se esta função terminar sem erro.
 */
export async function downloadMapFile(file: RemoteFile, onProgress: (received: number) => void) {
  if (!supportsMapStorage()) throw new Error("Este navegador não permite guardar mapas offline. Atualize o Chrome ou o Android System WebView.");
  const name = mapFileName(file.sha256);
  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle(name, { create: true });
  const saved = await handle.getFile();
  let offset = saved.size <= file.sizeBytes ? saved.size : 0;

  await navigator.storage.persist?.().catch(() => false);
  const estimate = await navigator.storage.estimate?.();
  if (estimate?.quota && estimate.usage !== undefined && file.sizeBytes - offset > estimate.quota - estimate.usage) {
    throw new Error("Não há espaço suficiente neste aparelho. Libere armazenamento e tente novamente.");
  }

  let hasher = sha256.create();
  if (offset) {
    const reader = saved.stream().getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) hasher.update(part.value);
  }

  if (offset < file.sizeBytes) {
    const response = await fetch(downloadUrl(file.url), { cache: "no-store", headers: offset ? { Range: `bytes=${offset}-` } : {} })
      .catch(() => { throw new Error("Não foi possível conectar para baixar o mapa. Verifique a internet e tente novamente."); });
    if (!response.ok || !response.body) throw new Error(`O servidor respondeu ${response.status} ao baixar o mapa.`);
    const range = response.headers.get("Content-Range");
    if (offset && (response.status !== 206 || (range && !range.startsWith(`bytes ${offset}-`)))) {
      // O servidor ignorou o intervalo: recomeça do zero com a resposta completa.
      if (response.status !== 200) throw new Error("O servidor devolveu um intervalo inesperado.");
      offset = 0;
      hasher = sha256.create();
    }
    const open = async () => {
      const stream = await handle.createWritable({ keepExistingData: offset > 0 });
      await stream.seek(offset);
      return stream;
    };
    let writable = await open();
    let uncommitted = 0;
    const reader = response.body.getReader();
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        if (offset + part.value.byteLength > file.sizeBytes) {
          offset = file.sizeBytes + 1;
          break;
        }
        await writable.write(part.value as Uint8Array<ArrayBuffer>);
        hasher.update(part.value);
        offset += part.value.byteLength;
        uncommitted += part.value.byteLength;
        onProgress(offset);
        if (uncommitted >= COMMIT_BYTES) {
          await writable.close();
          writable = await open();
          uncommitted = 0;
        }
      }
    } catch (error) {
      await writable.close().catch(() => {});
      if (error instanceof DOMException && error.name === "QuotaExceededError") {
        throw new Error("O armazenamento do aparelho encheu durante o download.");
      }
      throw new Error("O download foi interrompido. Toque em baixar novamente para continuar de onde parou.");
    }
    await writable.close().catch(() => {
      throw new Error("Não foi possível gravar o mapa no aparelho. Libere espaço e tente novamente.");
    });
  }

  if (offset < file.sizeBytes) throw new Error("O download terminou incompleto. Toque em baixar novamente para continuar.");
  const digest = [...hasher.digest()].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (offset > file.sizeBytes || digest !== file.sha256.toLowerCase()) {
    await root.removeEntry(name).catch(() => {});
    throw new Error("O tamanho ou o SHA-256 não conferem com o catálogo. Arquivo descartado.");
  }
}
