const DB_NAME = "nexus-trailmate";
const STORE_NAME = "tracks";
const DB_VERSION = 1;
function openDatabase() {
    if (typeof indexedDB === "undefined")
        return Promise.reject(new Error("Armazenamento de trilhas indisponível neste ambiente."));
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME))
                db.createObjectStore(STORE_NAME, { keyPath: "id" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Falha ao abrir o banco de trilhas."));
    });
}
function transact(mode, action) {
    return openDatabase().then((db) => new Promise((resolve, reject) => {
        let result;
        let hasResult = false;
        let settled = false;
        const tx = db.transaction(STORE_NAME, mode);
        const fail = (reason) => {
            if (settled)
                return;
            settled = true;
            db.close();
            reject(reason);
        };
        try {
            action(tx.objectStore(STORE_NAME), (value) => { result = value; hasResult = true; }, fail);
        }
        catch (error) {
            try {
                tx.abort();
            }
            catch { /* transação já encerrada */ }
            fail(error);
        }
        tx.oncomplete = () => {
            if (settled)
                return;
            settled = true;
            db.close();
            if (hasResult)
                resolve(result);
            else
                reject(new Error("A operação de trilhas terminou sem resultado."));
        };
        tx.onerror = () => fail(tx.error ?? new Error("Falha na operação de trilhas."));
        tx.onabort = () => fail(tx.error ?? new Error("Operação de trilhas cancelada."));
    }));
}
export function saveTrack(track) {
    return transact("readwrite", (store, resolve, reject) => {
        const request = store.put(track);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}
export function listTracks() {
    return transact("readonly", (store, resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result.map(({ id, name, createdAt, updatedAt, points }) => ({
            id, name, createdAt, updatedAt, pointCount: points.length,
        })));
        request.onerror = () => reject(request.error);
    });
}
export function getTrack(id) {
    return transact("readonly", (store, resolve, reject) => {
        const request = store.get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}
export function deleteTrack(id) {
    return transact("readwrite", (store, resolve, reject) => {
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}
