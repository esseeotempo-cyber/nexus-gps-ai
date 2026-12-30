/**
 * Persistent saved-route repository for offline navigation.
 * Stores the complete calculated route (geometry + maneuvers) in IndexedDB.
 * GPL-3.0-or-later.
 */
import type { PlaceHit, RouteOption } from "@/lib/types";

export type StoredRoute = {
  id: string;
  name: string;
  savedAt: string;
  origin: Pick<PlaceHit, "id" | "name" | "lat" | "lng">;
  destination: Pick<PlaceHit, "id" | "name" | "lat" | "lng">;
  stops: Array<Pick<PlaceHit, "id" | "name" | "lat" | "lng">>;
  route: RouteOption;
  /** Snapshot settings needed to explain how the route was planned. */
  preferences: { profile: string; avoidTolls: boolean; avoidHighways: boolean };
};

export type SavedRouteSummary = Pick<StoredRoute, "id" | "name" | "savedAt" | "origin" | "destination"> & {
  distanceM: number;
  durationS: number;
  pointCount: number;
};

const DB_NAME = "nexus-offline-routes";
const STORE_NAME = "routes";
const DB_VERSION = 1;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Armazenamento de rotas offline indisponível neste ambiente."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("savedAt", "savedAt");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir as rotas salvas."));
    request.onblocked = () => reject(new Error("O banco de rotas está ocupado por outra aba."));
  });
}

function transact<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, resolve: (value: T) => void, reject: (reason: unknown) => void) => void,
): Promise<T> {
  return openDatabase().then((db) => new Promise<T>((resolve, reject) => {
    let value: T;
    let hasValue = false;
    let settled = false;
    const tx = db.transaction(STORE_NAME, mode);
    const fail = (reason: unknown) => {
      if (settled) return;
      settled = true;
      db.close();
      reject(reason);
    };
    try {
      action(tx.objectStore(STORE_NAME), (result) => { value = result; hasValue = true; }, fail);
    } catch (error) {
      try { tx.abort(); } catch { /* transaction already closed */ }
      fail(error);
    }
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      db.close();
      if (hasValue) resolve(value!);
      else reject(new Error("A operação de rota terminou sem resultado."));
    };
    tx.onerror = () => fail(tx.error ?? new Error("Falha ao gravar a rota."));
    tx.onabort = () => fail(tx.error ?? new Error("Gravação da rota cancelada."));
  }));
}

function validateRoute(route: RouteOption): void {
  if (!route || !Array.isArray(route.coords) || route.coords.length < 2) {
    throw new Error("A rota não contém geometria suficiente para navegação offline.");
  }
  if (!Array.isArray(route.steps) || route.steps.length === 0) {
    throw new Error("A rota não contém instruções de navegação.");
  }
  for (const point of route.coords) {
    if (!Array.isArray(point) || point.length !== 2 ||
      !Number.isFinite(point[0]) || point[0] < -180 || point[0] > 180 ||
      !Number.isFinite(point[1]) || point[1] < -90 || point[1] > 90) {
      throw new Error("A geometria da rota contém coordenadas inválidas.");
    }
  }
}

export function saveOfflineRoute(route: StoredRoute): Promise<void> {
  validateRoute(route.route);
  if (!route.id || !route.name || !route.origin || !route.destination) {
    return Promise.reject(new Error("Identificação, origem e destino são obrigatórios."));
  }
  return transact<void>("readwrite", (store, resolve, reject) => {
    const request = store.put(route);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("Não foi possível salvar a rota."));
  });
}

export function listOfflineRoutes(): Promise<SavedRouteSummary[]> {
  return transact<SavedRouteSummary[]>("readonly", (store, resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => {
      const routes = request.result as StoredRoute[];
      resolve(routes
        .map(({ id, name, savedAt, origin, destination, route }) => ({
          id, name, savedAt, origin, destination,
          distanceM: route.distance,
          durationS: route.duration + route.delay,
          pointCount: route.coords.length,
        }))
        .sort((a, b) => b.savedAt.localeCompare(a.savedAt)));
    };
    request.onerror = () => reject(request.error ?? new Error("Não foi possível listar as rotas salvas."));
  });
}

export function getOfflineRoute(id: string): Promise<StoredRoute | undefined> {
  return transact<StoredRoute | undefined>("readonly", (store, resolve, reject) => {
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result as StoredRoute | undefined);
    request.onerror = () => reject(request.error ?? new Error("Não foi possível abrir a rota salva."));
  });
}

export function deleteOfflineRoute(id: string): Promise<void> {
  return transact<void>("readwrite", (store, resolve, reject) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("Não foi possível excluir a rota."));
  });
}
