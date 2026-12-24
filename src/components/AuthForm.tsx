"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, errorText } from "@/lib/client/api";

export default function AuthForm({ mode, next }: { mode: "login" | "register"; next: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const register = mode === "register";

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError("");
    try {
      await api(`/api/auth/${mode}`, { body: data });
      // Recarga completa: garante que todo o app veja a nova sessão.
      window.location.assign(next);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {register && (
        <div>
          <label htmlFor="name" className="label">
            Nome
          </label>
          <input id="name" name="name" required minLength={2} maxLength={80} autoComplete="name" className="field" />
        </div>
      )}
      <div>
        <label htmlFor="email" className="label">
          E-mail
        </label>
        <input id="email" name="email" type="email" required autoComplete="email" className="field" />
      </div>
      <div>
        <label htmlFor="password" className="label">
          Senha
        </label>
        <input id="password" name="password" type="password" required minLength={register ? 8 : 1} autoComplete={register ? "new-password" : "current-password"} aria-describedby={register ? "hint" : undefined} className="field" />
        {register && (
          <p id="hint" className="mt-1.5 text-sm text-muted">
            Pelo menos 8 caracteres.
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="rounded-xl bg-[#5a2745] px-4 py-3">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className="btn-primary min-h-13 w-full text-lg">
        {busy ? "Aguarde…" : register ? "Criar conta" : "Entrar"}
      </button>
      {register && (
        <p className="text-sm text-muted">
          Ao criar a conta, você concorda com a{" "}
          <Link href="/privacidade" className="font-semibold text-ink underline">
            política de privacidade
          </Link>
          .
        </p>
      )}
      <p className="pt-2 text-base text-muted">
        {register ? "Já tem conta? " : "Ainda não tem conta? "}
        <Link href={`${register ? "/entrar" : "/criar-conta"}?next=${encodeURIComponent(next)}`} className="font-semibold text-ink underline">
          {register ? "Entrar" : "Criar conta"}
        </Link>
      </p>
    </form>
  );
}
