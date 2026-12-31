/** Voz do usuário: frases gravadas no aparelho para a navegação falar com a voz dele. */
export const VOICE_PHRASES = [
  { id: "prepare", label: "Prepare-se para a manobra", match: /prepare-se/i },
  { id: "posicione", label: "Posicione-se na faixa", match: /posicione-se/i },
  { id: "esquerda", label: "Vire à esquerda", match: /à esquerda|a esquerda/i },
  { id: "direita", label: "Vire à direita", match: /à direita|a direita/i },
  { id: "retorno", label: "Faça o retorno", match: /retorno|meia-volta/i },
  { id: "rotatoria", label: "Na rotatória, siga pela saída indicada", match: /rotatória|rotatoria/i },
  { id: "saida", label: "Pegue a saída indicada", match: /pegue a .*saída|saia da rotatória/i },
  { id: "frente", label: "Siga em frente", match: /siga em frente|continue em frente|siga pela/i },
  { id: "chegou", label: "Você chegou ao destino", match: /chegou ao destino|chegar ao destino/i },
  { id: "excesso", label: "Você está acima do limite, reduza", match: /acima do limite/i },
  { id: "radar", label: "Atenção, radar à frente", match: /radar/i },
  { id: "transito", label: "Atenção, trânsito parado à frente", match: /trânsito parado/i },
  { id: "desvio", label: "Desviando do trânsito parado", match: /desvio|desviando/i },
  { id: "curva", label: "Curva perigosa, reduza", match: /curva/i },
  { id: "risco", label: "Ponto de risco à frente, redobre a atenção", match: /ponto de risco|acidente|perigo/i },
  { id: "recalculando", label: "Recalculando a rota", match: /recalcul/i },
  { id: "offline", label: "Sem internet, seguindo pela rota salva", match: /sem internet/i },
  { id: "online", label: "Internet de volta", match: /internet de volta/i },
  { id: "fora-rota", label: "Volte para o caminho destacado", match: /volte para|fora da rota/i },
  { id: "iniciando", label: "Iniciando a navegação, boa viagem", match: /iniciando|boa viagem|vamos/i },
  { id: "faixa-esquerda", label: "Use a faixa da esquerda", match: /faixas? da esquerda/i },
  { id: "faixa-direita", label: "Use a faixa da direita", match: /faixas? da direita/i },
  { id: "faixa-meio", label: "Use a faixa do meio", match: /faixas? do meio/i },
  { id: "mantenha", label: "Mantenha-se nesta via", match: /mantenha-se|manter-se/i },
  { id: "acesso", label: "Pegue o acesso indicado", match: /pegue o acesso|pegar o acesso/i },
  { id: "fluxo", label: "Entre no fluxo com atenção", match: /entre no fluxo|entrar no fluxo/i },
  { id: "parada", label: "Você chegou à parada", match: /chegou à parada|chegar à parada/i },
  { id: "curva-fechada", label: "Faça a curva fechada com cuidado", match: /curva fechada/i },
  { id: "levemente", label: "Vire levemente", match: /levemente/i },
  { id: "dist-100", label: "Em cem metros", match: /cem metros|100 metros/i },
  { id: "dist-200", label: "Em duzentos metros", match: /duzentos metros|200 metros/i },
  { id: "dist-300", label: "Em trezentos metros", match: /trezentos metros|300 metros/i },
  { id: "dist-500", label: "Em quinhentos metros", match: /quinhentos metros|500 metros/i },
  { id: "dist-1000", label: "Em um quilômetro", match: /um quilômetro|1 quilômetro|mil metros/i },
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

/** Toca distância + aviso gravados em sequência; retorna true se tocou. */
export function playUserVoice(text: string, recordings: Map<string, string>): boolean {
  const dist = VOICE_PHRASES.find((p) => p.id.startsWith("dist-") && recordings.has(p.id) && p.match.test(text));
  const main = VOICE_PHRASES.find((p) => !p.id.startsWith("dist-") && recordings.has(p.id) && p.match.test(text));
  if (!main && !dist) return false;
  const queue = [dist, main].filter(Boolean) as (typeof VOICE_PHRASES)[number][];
  const playNext = (i: number) => {
    if (i >= queue.length) return;
    const audio = new Audio(recordings.get(queue[i].id));
    audio.onended = () => playNext(i + 1);
    void audio.play().catch(() => playNext(i + 1));
  };
  playNext(0);
  return true;
}
