"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

export default function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
      className="m-auto max-h-[90dvh] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-edge bg-panel p-0 text-ink backdrop:bg-[#10142f]/70"
    >
      <div className="p-5">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-xl font-bold">{title}</h2>
          <button type="button" onClick={() => ref.current?.close()} aria-label="Fechar" className="-mr-2 grid size-11 place-items-center rounded-full text-muted hover:bg-raised hover:text-ink">
            <X className="size-6" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
