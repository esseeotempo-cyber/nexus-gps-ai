import { and, eq, gt } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import AccountPanel from "@/components/AccountPanel";
import PageShell from "@/components/PageShell";
import { db } from "@/db";
import { shares } from "@/db/schema";
import { fmtDistance, fmtDuration } from "@/lib/format";
import { learnedLead, recentDrives } from "@/lib/server/driving";
import { pageUser } from "@/lib/server/guard";
import { integrations } from "@/lib/server/integrations";
import { whatsappConfig } from "@/lib/server/whatsapp";

export const metadata: Metadata = { title: "Conta" };

export default async function AccountPage() {
  const user = await pageUser("/conta");
  const [rows, live] = await Promise.all([
    recentDrives(user.id),
    db
      .select({ token: shares.token, destName: shares.destName })
      .from(shares)
      .where(and(eq(shares.userId, user.id), gt(shares.expiresAt, new Date()))),
  ]);
  return (
    <PageShell title="Conta">
      <AccountPanel
        user={{ name: user.name, email: user.email, settings: user.settings, whatsappPhone: user.whatsappPhone }}
        drives={rows.map((d) => ({
          id: d.id,
          destName: d.destName,
          distance: fmtDistance(d.distanceM),
          duration: fmtDuration(d.durationS),
          overspeedPct: d.overspeedPct,
          hardBrakes: d.hardBrakes,
        }))}
        shares={live}
        learned={learnedLead(rows)}
        whatsapp={{ ready: Boolean(whatsappConfig()), number: process.env.WHATSAPP_DISPLAY_NUMBER?.replace(/\D/g, "") || null }}
      />
      <section className="border-t border-edge/70 py-7">
        <h2 className="text-2xl font-bold">Fontes de dados</h2>
        <p className="mt-1 text-muted">O que está conectado neste servidor agora.</p>
        <ul className="mt-4 divide-y divide-edge/50">
          {integrations().map((i) => (
            <li key={i.name} className="grid gap-x-6 py-3 sm:grid-cols-[1fr_auto]">
              <div>
                <p className="font-semibold">{i.name}</p>
                <p>{i.use}</p>
                <p className="text-sm text-muted">{i.note}</p>
              </div>
              <p className={`text-sm font-bold ${i.on ? "text-[#6ff0b4]" : "text-muted"}`}>{i.on ? "Conectado" : "Não conectado"}</p>
            </li>
          ))}
        </ul>
      </section>
      <Link href="/privacidade" className="font-semibold underline">
        Política de privacidade
      </Link>
    </PageShell>
  );
}
