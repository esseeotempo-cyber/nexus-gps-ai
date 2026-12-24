import Link from "next/link";
import type { ReactNode } from "react";
import AppNav from "./AppNav";

export default function PageShell({
  title,
  signedIn = true,
  action,
  back,
  children,
}: {
  title: string;
  signedIn?: boolean;
  action?: { href: string; label: string };
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col-reverse wide:flex-row">
      <AppNav signedIn={signedIn} />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-5 pt-7 pb-16 sm:px-8 wide:pt-10">
          {back && (
            <Link href={back.href} className="mb-3 inline-flex min-h-9 items-center text-base font-semibold text-muted hover:text-ink">
              ← {back.label}
            </Link>
          )}
          <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-4xl font-extrabold">{title}</h1>
            {action && (
              <Link href={action.href} className="btn-primary">
                {action.label}
              </Link>
            )}
          </header>
          {children}
        </div>
      </main>
    </div>
  );
}
