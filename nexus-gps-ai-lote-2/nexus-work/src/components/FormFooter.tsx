"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorText } from "@/lib/client/api";

/** Envio, erro e exclusão compartilhados pelos formulários de cadastro. */
export function useRecord(endpoint: string, id: string | undefined, back: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (method: string, body?: unknown) => {
    setBusy(true);
    setError("");
    try {
      await api(id ? `${endpoint}/${id}` : endpoint, { method, body });
      router.push(back);
      router.refresh();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return { busy, error, setError, save: (body: unknown) => run(id ? "PUT" : "POST", body), remove: () => run("DELETE") };
}

export default function FormFooter({ busy, error, back, saveLabel, onDelete, what }: { busy: boolean; error: string; back: string; saveLabel: string; onDelete?: () => void; what: string }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-xl bg-[#5a2745] px-4 py-3">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? "Salvando…" : saveLabel}
        </button>
        <Link href={back} className="btn-quiet">
          Cancelar
        </Link>
        {onDelete && !confirm && (
          <button type="button" onClick={() => setConfirm(true)} className="btn-danger ml-auto">
            Excluir
          </button>
        )}
      </div>
      {onDelete && confirm && (
        <div role="alertdialog" aria-label="Confirmar exclusão" className="flex flex-wrap items-center gap-3 rounded-xl border border-[#8a3f5f] p-4">
          <p className="mr-auto">Excluir {what}? Não dá para desfazer.</p>
          <button type="button" disabled={busy} onClick={onDelete} className="btn-danger">
            Excluir
          </button>
          <button type="button" onClick={() => setConfirm(false)} className="btn-quiet">
            Manter
          </button>
        </div>
      )}
    </div>
  );
}
