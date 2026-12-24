import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AuthForm from "@/components/AuthForm";
import PageShell from "@/components/PageShell";
import { safeNext } from "@/lib/next-path";
import { getUser } from "@/lib/server/auth";

export const metadata: Metadata = { title: "Criar conta" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next);
  if (await getUser()) redirect(next);
  return (
    <PageShell title="Criar conta" signedIn={false}>
      <div className="max-w-md">
        <AuthForm mode="register" next={next} />
      </div>
    </PageShell>
  );
}
