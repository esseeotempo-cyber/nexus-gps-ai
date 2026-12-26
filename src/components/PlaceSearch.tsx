"use client";

import { MapPin, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api, errorText } from "@/lib/client/api";
import { searchOfflinePlaces } from "@/lib/client/offlineSearch";
import type { LngLat, PlaceHit } from "@/lib/types";

/** Campo de busca com sugestões do OpenStreetMap, navegável pelo teclado. */
export default function PlaceSearch({
  label,
  value,
  placeholder,
  near,
  onSelect,
  onClear,
  icon,
  extra,
  autoFocus,
}: {
  label: string;
  value: string;
  placeholder: string;
  near?: LngLat;
  onSelect: (hit: PlaceHit) => void;
  onClear?: () => void;
  icon?: ReactNode;
  extra?: ReactNode;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const [cursor, setCursor] = useState(0);
  const nearRef = useRef(near);
  useEffect(() => {
    nearRef.current = near;
  });
  const query = text?.trim() ?? "";
  const open = text !== null && query.length >= 3;

  useEffect(() => {
    if (query.length < 3) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      setState("loading");
      try {
        const n = nearRef.current;
        const bias = n ? `&lat=${n[1]}&lng=${n[0]}` : "";
        const found = await api<PlaceHit[]>(`/api/geocode?q=${encodeURIComponent(query)}${bias}`, { signal: abort.signal });
        setHits(found);
        setCursor(0);
        setState("done");
      } catch (err) {
        if (abort.signal.aborted) return;
        try {
          const local = await searchOfflinePlaces(query, nearRef.current);
          if (abort.signal.aborted) return;
          if (local === null) {
            setMessage(`Busca online indisponível (${errorText(err)}). Não há índice OSM offline instalado para esta região.`);
            setState("error");
            return;
          }
          setHits(local);
          setCursor(0);
          if (local.length) setState("done");
          else {
            setMessage("Nenhum resultado no índice OSM offline instalado.");
            setState("error");
          }
        } catch (offlineError) {
          if (abort.signal.aborted) return;
          setMessage(`Busca online indisponível (${errorText(err)}). O índice offline falhou: ${errorText(offlineError)}`);
          setState("error");
        }
      }
    }, 280);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query]);

  const choose = (hit: PlaceHit) => {
    setText(null);
    setHits([]);
    setState("idle");
    onSelect(hit);
  };

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setText(null);
      }}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="flex min-h-12 items-center gap-2.5 rounded-xl border border-edge bg-night pl-3 focus-within:border-route">
        {icon ?? <MapPin className="size-5 shrink-0 text-muted" aria-hidden />}
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={text ?? value}
          onFocus={(e) => {
            setText(value);
            e.target.select();
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setCursor((c) => Math.min(hits.length - 1, c + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setCursor((c) => Math.max(0, c - 1));
            } else if (e.key === "Enter" && open) {
              e.preventDefault();
              if (hits[cursor]) choose(hits[cursor]);
            } else if (e.key === "Escape") setText(null);
          }}
          className="h-12 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-[#8e98cb]"
        />
        {onClear && value && (
          <button type="button" onClick={onClear} aria-label={`Limpar ${label.toLowerCase()}`} className="grid size-11 place-items-center text-muted hover:text-ink">
            <X className="size-5" aria-hidden />
          </button>
        )}
        {extra}
      </div>
      {open && (
        <ul id={`${id}-list`} role="listbox" className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-edge bg-panel p-1.5 shadow-[0_12px_28px_rgba(12,16,42,0.55)]">
          {state === "loading" && !hits.length && <li className="px-3 py-3 text-muted">Buscando…</li>}
          {state === "error" && <li className="px-3 py-3 text-danger">{message}</li>}
          {state === "done" && !hits.length && <li className="px-3 py-3 text-muted">Nada encontrado. Inclua a cidade ou cole as coordenadas.</li>}
          {hits.map((h, i) => (
            <li key={h.id} role="option" aria-selected={i === cursor}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(h)}
                className={`block w-full rounded-lg px-3 py-2.5 text-left hover:bg-raised ${i === cursor ? "bg-raised" : ""}`}
              >
                <span className="block font-semibold">{h.name}</span>
                {h.detail && <span className="block text-sm text-muted">{h.detail}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
