"use client";

import { Mic, Send, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorText } from "@/lib/client/api";
import { fmtDistance, fmtDuration } from "@/lib/format";
import type { CopilotAction, CopilotReply, Poi } from "@/lib/types";

type Message = { role: "user" | "assistant"; content: string; tools?: string[]; engine?: string; actions?: CopilotAction[]; error?: boolean };

const EXAMPLES = [
  "Me leva para Criciúma sem pedágio",
  "Começa a navegação",
  "Passa num posto antes",
  "Usa a rota mais rápida",
  "Câmera interna e fotos reais da rua",
  "Evita pedágio e avisa mais cedo",
];

/** Comandos que trocam a rota durante a navegação pedem confirmação fora do modo assume. */
function needsConfirmation(a: CopilotAction, navigating: boolean, assumes: boolean): boolean {
  if (!navigating || assumes) return false;
  if (a.type === "routes") return true;
  return (
    a.type === "control" &&
    ["add-stop", "select-route", "clear-route", "swap-origin-destination"].includes(a.control.command)
  );
}

function confirmationLabel(a: CopilotAction): string {
  if (a.type === "routes") return `Trocar para esta rota (${fmtDuration(a.result.routes[0].duration + a.result.routes[0].delay)})`;
  if (a.type !== "control") return "Aplicar";
  switch (a.control.command) {
    case "add-stop":
      return `Adicionar parada: ${a.control.place.name}`;
    case "select-route":
      return `Trocar para a rota ${{ fastest: "mais rápida", shortest: "mais curta", cheapest: "mais barata", first: "recomendada" }[a.control.criterion]}`;
    case "clear-route":
      return "Encerrar e limpar a rota";
    case "swap-origin-destination":
      return "Inverter origem e destino";
    default:
      return "Aplicar";
  }
}

type Recognition = {
  lang: string;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: { 0: { transcript: string }; isFinal: boolean }[] }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function recognitionClass(): (new () => Recognition) | null {
  const w = window as unknown as Record<string, (new () => Recognition) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export default function CopilotPanel({
  getContext,
  navigating,
  onAction,
  onAddStop,
  onGoTo,
  onUseRoute,
  speak,
  onClose,
  messages,
  setMessages,
  assumes,
  onAssumesChange,
  initialCommand,
}: {
  getContext: () => unknown;
  navigating: boolean;
  onAction: (a: CopilotAction) => void;
  onAddStop: (p: Poi) => void;
  onGoTo: (p: Poi) => void;
  onUseRoute: (a: Extract<CopilotAction, { type: "routes" }>) => void;
  speak: (text: string) => void;
  onClose: () => void;
  messages: Message[];
  setMessages: (fn: (m: Message[]) => Message[]) => void;
  /** Muse no comando: aplica rotas e ações sem pedir confirmação. */
  assumes: boolean;
  onAssumesChange: (v: boolean) => void;
  initialCommand?: string;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [applied, setApplied] = useState<Set<string>>(new Set());
  const rec = useRef<Recognition | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);
  const sentInitial = useRef(false);
  useEffect(() => {
    if (initialCommand && !sentInitial.current) {
      sentInitial.current = true;
      void ask(initialCommand);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCommand]);
  useEffect(() => () => rec.current?.stop(), []);

  const ask = async (question: string) => {
    const message = question.trim();
    if (!message || busy) return;
    setText("");
    setBusy(true);
    const history = messages.filter((m) => !m.error).slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 2000) }));
    setMessages((m) => [...m, { role: "user", content: message }]);
    try {
      const r = await api<CopilotReply>("/api/copilot", { body: { message, context: getContext(), history } });
      setMessages((m) => [...m, { role: "assistant", content: r.reply, tools: r.tools, engine: r.engine, actions: r.actions }]);
      speak(r.reply);
      // No comando, a Muse assume o app e aplica tudo; fora dele, trocar
      // de rota durante a navegação exige confirmação do motorista.
      r.actions.filter((a) => !needsConfirmation(a, navigating, assumes)).forEach(onAction);
    } catch (err) {
      setMessages((m) => [...m, { role: "assistant", content: errorText(err), error: true }]);
    } finally {
      setBusy(false);
    }
  };

  const listen = () => {
    setVoiceError("");
    if (listening) {
      rec.current?.stop();
      return;
    }
    const Klass = recognitionClass();
    if (!Klass) {
      setVoiceError("Este navegador não reconhece voz. No Android, use o Chrome.");
      return;
    }
    const r = new Klass();
    r.lang = "pt-BR";
    r.interimResults = true;
    let final = "";
    r.onresult = (e) => {
      const result = e.results[e.results.length - 1];
      setText(result[0].transcript);
      // No Android o resultado às vezes termina sem marcar isFinal.
      final = result[0].transcript;
    };
    r.onerror = (e) => {
      setVoiceError(e.error === "not-allowed" ? "Microfone bloqueado. Libere o acesso no navegador." : "Não consegui ouvir. Tente de novo.");
    };
    r.onend = () => {
      setListening(false);
      if (final) void ask(final);
    };
    rec.current = r;
    setListening(true);
    r.start();
  };

  return (
    <section aria-label="Muse, sua copiloto" className="sheet-in flex h-full flex-col bg-panel">
      <header className="flex items-center justify-between border-b border-edge py-2 pr-2 pl-4">
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-cyan-300 via-sky-500 to-emerald-400 text-white shadow-[0_10px_24px_rgba(14,165,233,0.45)]" aria-hidden>
            <Sparkles className="size-5" />
          </span>
          <div className="leading-tight">
            <h2 className="text-lg font-bold">Muse</h2>
            <p className="text-xs font-semibold text-muted">sua copiloto no NEXUS</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Fechar a Muse" className="grid size-11 place-items-center rounded-full text-muted hover:bg-raised hover:text-ink">
          <X className="size-6" aria-hidden />
        </button>
      </header>
      <div className="flex items-center justify-between gap-3 border-b border-edge px-4 py-2.5">
        <p className="text-sm font-semibold">
          {assumes ? "Muse no comando do app" : "Muse assume o app"}
          <span className="block text-xs font-medium text-muted">{assumes ? "Eu traço, troco a rota e resolvo sem te interromper." : "Liga aqui e eu executo direto, sem pedir confirmação."}</span>
        </p>
        <button
          type="button"
          role="switch"
          aria-checked={assumes}
          aria-label="Muse assume o app"
          onClick={() => onAssumesChange(!assumes)}
          className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${assumes ? "bg-gradient-to-r from-cyan-400 to-emerald-400" : "bg-raised"}`}
        >
          <span className={`absolute top-1 size-6 rounded-full bg-white shadow transition-all ${assumes ? "left-7" : "left-1"}`} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {!messages.length && (
          <div>
            <p className="mb-3 text-lg">Oi! Eu sou a Muse e assumo o app inteiro: traço rotas, começo a navegação, adiciono paradas, troco câmera e configurações e consulto radares, alertas e clima de verdade pra você.</p>
            <ul className="space-y-2">
              {EXAMPLES.map((e) => (
                <li key={e}>
                  <button type="button" onClick={() => ask(e)} className="min-h-11 w-full rounded-full bg-raised px-5 py-2.5 text-left text-base hover:bg-edge">
                    {e}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ul className="space-y-3">
          {messages.map((m, i) => (
            <li key={i} className={m.role === "user" ? "ml-10 text-right" : "mr-4"}>
              <p
                className={`inline-block rounded-2xl px-4 py-2.5 text-left text-base leading-relaxed ${
                  m.role === "user" ? "bg-route text-night" : m.error ? "bg-[#5a2745]" : "bg-raised"
                }`}
              >
                {m.content}
              </p>
              {m.tools && m.tools.length > 0 && (
                <p className="mt-1 text-sm text-muted">
                  Consultou {m.tools.join(", ")}. {m.engine}
                </p>
              )}
              {m.actions?.map((a, j) => {
                if (needsConfirmation(a, navigating, assumes)) {
                  const key = `${i}-${j}`;
                  return (
                    <button
                      key={j}
                      type="button"
                      disabled={applied.has(key)}
                      onClick={() => {
                        setApplied((prev) => new Set(prev).add(key));
                        if (a.type === "routes") onUseRoute(a);
                        else onAction(a);
                      }}
                      className="btn-primary mt-2 disabled:opacity-50"
                    >
                      {applied.has(key) ? "Aplicado" : confirmationLabel(a)}
                    </button>
                  );
                }
                if (a.type === "pois")
                  return (
                    <ul key={j} className="mt-2 space-y-1.5">
                      {a.items.slice(0, 5).map((p) => (
                        <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-edge py-2 pr-2 pl-3.5">
                          <span className="min-w-0">
                            <span className="block truncate font-semibold">{p.name}</span>
                            <span className="num block text-sm text-muted">{fmtDistance(p.distance)}</span>
                          </span>
                          <button type="button" onClick={() => (p.at === undefined ? onGoTo(p) : onAddStop(p))} className="btn-quiet shrink-0 text-sm">
                            {p.at === undefined ? "Ir" : "Adicionar parada"}
                          </button>
                        </li>
                      ))}
                    </ul>
                  );
                return null;
              })}
            </li>
          ))}
          {busy && <li className="text-muted">Consultando…</li>}
        </ul>
        <div ref={end} />
      </div>
      {voiceError && <p className="px-4 pb-2 text-sm text-danger">{voiceError}</p>}
      <form
        className="flex items-center gap-2 border-t border-edge p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
      >
        <button type="button" onClick={listen} aria-pressed={listening} aria-label={listening ? "Parar de ouvir" : "Falar com a Muse"} className="hud-btn bg-raised aria-pressed:bg-danger">
          <Mic className="size-5" aria-hidden />
        </button>
        <input aria-label="Pergunta para a Muse" value={text} onChange={(e) => setText(e.target.value)} placeholder={listening ? "Ouvindo…" : "Fala comigo: para onde vamos?"} maxLength={500} className="field min-h-12" />
        <button type="submit" disabled={busy || !text.trim()} aria-label="Enviar" className="hud-btn bg-route text-night hover:bg-[#7cebf9] disabled:opacity-50">
          <Send className="size-5" aria-hidden />
        </button>
      </form>
    </section>
  );
}
export type { Message };
