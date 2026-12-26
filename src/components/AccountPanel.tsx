"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { api, errorText } from "@/lib/client/api";
import { PROFILES, VIEW_MODES, type Profile, type Settings, type ViewMode } from "@/lib/settings";

function Section({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <section className="border-t border-edge/70 py-7 first:border-t-0 first:pt-0">
      <h2 className="text-2xl font-bold">{title}</h2>
      {text && <p className="mt-1 text-muted">{text}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Switch({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-14 cursor-pointer items-center justify-between gap-6 py-2">
      <span>
        <span className="block font-semibold">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden className="relative h-8 w-14 shrink-0 rounded-full bg-edge transition-colors after:absolute after:top-1 after:left-1 after:size-6 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-route peer-checked:after:translate-x-6 peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-route" />
    </label>
  );
}

export type Drive = { id: string; destName: string; distance: string; duration: string; overspeedPct: number; hardBrakes: number };
export type Share = { token: string; destName: string };

export default function AccountPanel({
  user,
  drives,
  shares,
  learned,
  whatsapp,
}: {
  user: { name: string; email: string; settings: Settings; whatsappPhone: string | null };
  drives: Drive[];
  shares: Share[];
  learned: number;
  whatsapp: { ready: boolean; number: string | null };
}) {
  const router = useRouter();
  const [settings, setSettings] = useState(user.settings);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [code, setCode] = useState("");
  const [confirming, setConfirming] = useState(false);

  const run = async (job: () => Promise<unknown>, done?: string) => {
    setMessage(null);
    try {
      await job();
      if (done) setMessage({ text: done });
      router.refresh();
    } catch (err) {
      setMessage({ text: errorText(err), bad: true });
    }
  };
  const set = (patch: Partial<Settings>) => {
    const before = settings;
    setSettings({ ...settings, ...patch });
    void run(() =>
      api("/api/me", { method: "PATCH", body: { settings: patch } }).catch((err) => {
        setSettings(before);
        throw err;
      }),
    );
  };
  const rename = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name"));
    void run(() => api("/api/me", { method: "PATCH", body: { name } }), "Nome atualizado.");
  };

  return (
    <div>
      {message && (
        <p role="status" className={`sticky top-3 z-10 mb-5 rounded-xl px-4 py-3 font-semibold ${message.bad ? "bg-[#5a2745]" : "bg-sign"}`}>
          {message.text}
        </p>
      )}

      <Section title="Perfil" text={user.email}>
        <form onSubmit={rename} className="flex max-w-md items-end gap-2">
          <div className="flex-1">
            <label htmlFor="name" className="label">
              Nome
            </label>
            <input id="name" name="name" defaultValue={user.name} required minLength={2} maxLength={80} className="field" />
          </div>
          <button type="submit" className="btn-quiet">
            Salvar
          </button>
        </form>
      </Section>

      <Section title="Navegação">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="profile" className="label">
              Prioridade das rotas
            </label>
            <select id="profile" value={settings.profile} onChange={(e) => set({ profile: e.target.value as Profile })} className="field">
              {Object.entries(PROFILES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="view" className="label">
              Visão durante a navegação
            </label>
            <select id="view" value={settings.view} onChange={(e) => set({ view: e.target.value as ViewMode })} className="field">
              {Object.entries(VIEW_MODES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-4 divide-y divide-edge/50">
          <Switch label="Voz" hint="Instruções faladas em português" on={settings.voice} onChange={(voice) => set({ voice })} />
          <Switch label="Evitar pedágios" on={settings.avoidTolls} onChange={(avoidTolls) => set({ avoidTolls })} />
          <Switch label="Evitar rodovias" on={settings.avoidHighways} onChange={(avoidHighways) => set({ avoidHighways })} />
        </div>
        <div className="mt-5 rounded-xl border border-edge/70 p-4">
          <h3 className="font-bold">Calibração da velocidade GPS</h3>
          <p className="mt-1 text-sm text-muted">Ajuste somente após comparar o GPS com o velocímetro em condições estáveis. Offset inicial de +11,5 km/h para compensar a diferença observada. Confirme em comparação segura com o velocímetro.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="speedCalibrationFactor" className="label">Fator multiplicador (0,80 a 1,20)</label>
              <input id="speedCalibrationFactor" type="number" inputMode="decimal" min="0.8" max="1.2" step="0.01" value={settings.speedCalibrationFactor} onChange={(e) => set({ speedCalibrationFactor: Math.min(1.2, Math.max(0.8, Number(e.target.value) || 1)) })} className="field" />
            </div>
            <div>
              <label htmlFor="speedCalibrationOffsetKmh" className="label">Compensação (km/h, +10 a +13)</label>
              <input id="speedCalibrationOffsetKmh" type="number" inputMode="decimal" min="10" max="13" step="0.5" value={settings.speedCalibrationOffsetKmh} onChange={(e) => set({ speedCalibrationOffsetKmh: Math.min(13, Math.max(10, Number(e.target.value) || 11.5)) })} className="field" />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">A compensação altera apenas a velocidade exibida; não altera a posição, a progressão da rota nem os cálculos internos de movimento.</p>
        </div>
        <div className="mt-4 max-w-md">
          <label htmlFor="lead" className="label">
            Antecedência das instruções
          </label>
          <select id="lead" value={String(settings.lead)} onChange={(e) => set({ lead: Number(e.target.value) })} className="field">
            <option value="0.8">Mais em cima da hora</option>
            <option value="1">Padrão</option>
            <option value="1.25">Mais cedo</option>
            <option value="1.5">Bem mais cedo</option>
          </select>
        </div>
      </Section>

      <Section title="Condução adaptativa" text="Com sua permissão, o app grava um resumo de cada viagem com GPS (distância, tempo, freadas fortes e excesso de velocidade) e adianta as instruções quando isso ajuda. O trajeto nunca é gravado.">
        <div className="divide-y divide-edge/50">
          <Switch label="Gravar resumo das viagens" on={settings.recordDrives} onChange={(recordDrives) => set({ recordDrives })} />
          <Switch
            label="Ajustar a antecedência sozinho"
            hint={learned > 1 ? `Hoje as instruções chegam ${Math.round((learned - 1) * 100)}% mais cedo.` : "Precisa de pelo menos duas viagens gravadas."}
            on={settings.adaptive}
            onChange={(adaptive) => set({ adaptive })}
          />
        </div>
        {drives.length > 0 && (
          <>
            <ul className="mt-4 divide-y divide-edge/50">
              {drives.map((d) => (
                <li key={d.id} className="flex flex-wrap justify-between gap-x-4 py-2.5">
                  <span className="font-semibold">{d.destName}</span>
                  <span className="num text-muted">
                    {d.distance}, {d.duration}, {d.hardBrakes} freada(s) forte(s), {d.overspeedPct}% acima do limite
                  </span>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => run(() => api("/api/drives", { method: "DELETE" }), "Histórico apagado.")} className="btn-quiet mt-3">
              Apagar histórico
            </button>
          </>
        )}
      </Section>

      <Section title="WhatsApp" text="Converse com o copiloto por texto e envie sua localização pelo próprio WhatsApp.">
        {user.whatsappPhone ? (
          <div className="flex flex-wrap items-center gap-4">
            <p>
              Conectado ao número final <strong className="num">{user.whatsappPhone.slice(-4)}</strong>.
            </p>
            <button type="button" className="btn-danger" onClick={() => run(() => api("/api/whatsapp/link", { method: "DELETE" }), "WhatsApp desconectado e localização apagada.")}>
              Desconectar
            </button>
          </div>
        ) : !whatsapp.ready ? (
          <p className="text-muted">Indisponível: o administrador precisa configurar as credenciais da WhatsApp Cloud API neste servidor.</p>
        ) : code ? (
          <div>
            <p>Envie este código para o número do NEXUS:</p>
            <p className="num my-2 text-2xl font-extrabold tracking-wide">{code}</p>
            {whatsapp.number && (
              <a href={`https://wa.me/${whatsapp.number}?text=${code}`} target="_blank" rel="noreferrer" className="btn-primary">
                Abrir o WhatsApp
              </a>
            )}
          </div>
        ) : (
          <button type="button" className="btn-primary" onClick={() => run(async () => setCode((await api<{ code: string }>("/api/whatsapp/link", { method: "POST" })).code))}>
            Conectar meu número
          </button>
        )}
      </Section>

      <Section title="Seus dados" text="Direitos garantidos pela LGPD, sem precisar pedir a ninguém.">
        {shares.length > 0 && (
          <ul className="mb-4 divide-y divide-edge/50">
            {shares.map((s) => (
              <li key={s.token} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>Link ativo: viagem para {s.destName}</span>
                <button type="button" className="btn-quiet" onClick={() => run(() => api(`/api/share/${s.token}`, { method: "DELETE" }), "Compartilhamento encerrado.")}>
                  Encerrar
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-3">
          <a href="/api/me/export" download className="btn-quiet">
            Baixar meus dados
          </a>
          <button
            type="button"
            className="btn-quiet"
            onClick={() =>
              run(async () => {
                await api("/api/auth/logout", { method: "POST" });
                window.location.assign("/");
              })
            }
          >
            Sair da conta
          </button>
          {!confirming && (
            <button type="button" className="btn-danger" onClick={() => setConfirming(true)}>
              Excluir conta
            </button>
          )}
        </div>
        {confirming && (
          <div role="alertdialog" aria-label="Confirmar exclusão da conta" className="mt-4 rounded-xl border border-[#8a3f5f] p-4">
            <p className="mb-3">Lugares, viagens, alertas e histórico serão apagados agora, sem volta.</p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="btn-danger"
                onClick={() =>
                  run(async () => {
                    await api("/api/me", { method: "DELETE" });
                    window.location.assign("/");
                  })
                }
              >
                Excluir tudo
              </button>
              <button type="button" className="btn-quiet" onClick={() => setConfirming(false)}>
                Manter conta
              </button>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
