/**
 * IndexedDB track repository for persistent GPX activity storage.
 * Browser/Capacitor webview implementation; GPL-3.0-or-later.
 */
import type { TrailPoint } from "./types";
export type StoredTrack = { id: string; name: string; createdAt: string; updatedAt: string; points: TrailPoint[]; gpx: string };
export type TrackSummary = { id: string; name: string; createdAt: string; updatedAt: string; pointCount: number };
const DB_NAME = "nexus-trailmate";
const STORE_NAME = "tracks";
const DB_VERSION = 1;
function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Armazenamento de trilhas indisponível neste ambiente."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falha ao abrir o banco de trilhas."));
  });
}
function transact<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, setResult: (value: T) => void, reject: (reason?: unknown) => void) => void): Promise<T> {
  return openDatabase().then((db) => new Promise<T>((resolve, reject) => {
    let result: T | undefined;
    let hasResult = false;
    let settled = false;
    const tx = db.transaction(STORE_NAME, mode);
    const fail = (reason: unknown) => {
      if (settled) return;
      settled = true;
      db.close();
      reject(reason);
    };
    try {
      action(tx.objectStore(STORE_NAME), (value) => { result = value; hasResult = true; }, fail);
    } catch (error) {
      try { tx.abort(); } catch { /* transação já encerrada */ }
      fail(error);
    }
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      db.close();
      if (hasResult) resolve(result as T);
      else reject(new Error("A operação de trilhas terminou sem resultado."));
    };
    tx.onerror = () => fail(tx.error ?? new Error("Falha na operação de trilhas."));
    tx.onabort = () => fail(tx.error ?? new Error("Operação de trilhas cancelada."));
  }));
}
export function saveTrack(track: StoredTrack): Promise<void> {
  return transact<void>("readwrite", (store, resolve, reject) => {
    const request = store.put(track);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}
export function listTracks(): Promise<TrackSummary[]> {
  return transact<TrackSummary[]>("readonly", (store, resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve((request.result as StoredTrack[]).map(({ id, name, createdAt, updatedAt, points }) => ({
      id, name, createdAt, updatedAt, pointCount: points.length,
    })));
    request.onerror = () => reject(request.error);
  });
}
export function getTrack(id: string): Promise<StoredTrack | undefined> {
  return transact<StoredTrack | undefined>("readonly", (store, resolve, reject) => {
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result as StoredTrack | undefined);
    request.onerror = () => reject(request.error);
  });
}
export function deleteTrack(id: string): Promise<void> {
  return transact<void>("readwrite", (store, resolve, reject) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}
