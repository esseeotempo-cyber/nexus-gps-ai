/** Voz do usuário: frases gravadas no aparelho para a navegação falar com a voz dele. */
export const VOICE_PHRASES = [
  { id: "esquerda", label: "Vire à esquerda", match: /à esquerda|a esquerda/i },
  { id: "direita", label: "Vire à direita", match: /à direita|a direita/i },
  { id: "frente", label: "Siga em frente", match: /siga em frente|continue em frente/i },
  { id: "chegou", label: "Você chegou ao destino", match: /chegou|destino/i },
  { id: "radar", label: "Atenção, radar à frente", match: /radar/i },
  { id: "transito", label: "Atenção, trânsito parado à frente", match: /trânsito parado/i },
  { id: "curva", label: "Curva perigosa, reduza", match: /curva perigosa/i },
  { id: "recalculando", label: "Recalculando a rota", match: /recalcul/i },
] as const;

const DB = "nexus-user-voice";
const STORE = "kv";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    t.oncomplete = () => db.close();
  });
}

export const saveRecording = (id: string, blob: Blob) => tx("readwrite", (s) => s.put(blob, id));
export const deleteRecording = (id: string) => tx("readwrite", (s) => s.delete(id));

export async function loadRecordings(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const phrase of VOICE_PHRASES) {
    try {
      const blob = await tx<Blob | undefined>("readonly", (s) => s.get(phrase.id));
      if (blob) map.set(phrase.id, URL.createObjectURL(blob));
    } catch { /* sem gravação */ }
  }
  return map;
}

/** Toca a frase gravada que combina com o texto; retorna true se tocou. */
export function playUserVoice(text: string, recordings: Map<string, string>): boolean {
  for (const phrase of VOICE_PHRASES) {
    const url = recordings.get(phrase.id);
    if (url && phrase.match.test(text)) {
      void new Audio(url).play().catch(() => {});
      return true;
    }
  }
  return false;
}
