"use client";

import { AlertTriangle, CalendarDays, Download, Map, MapPin, Search, User } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Mapa", Icon: Map },
  { href: "/lugares", label: "Lugares", Icon: MapPin },
  { href: "/google-maps", label: "Buscar locais", Icon: Search },
  { href: "/viagens", label: "Viagens", Icon: CalendarDays },
  { href: "/alertas", label: "Alertas", Icon: AlertTriangle },
  { href: "/mapas-offline", label: "Mapas Offline", Icon: Download },
];

export default function AppNav({ signedIn }: { signedIn: boolean }) {
  const path = usePathname();
  const items = [...ITEMS, { href: signedIn ? "/conta" : "/entrar", label: signedIn ? "Conta" : "Entrar", Icon: User }];
  return (
    <nav aria-label="Principal" className="z-30 shrink-0 border-t border-edge bg-night pb-[env(safe-area-inset-bottom)] wide:w-22 short:overflow-y-auto wide:border-t-0 wide:border-r wide:pt-3">
      <ul className="flex justify-around wide:flex-col wide:gap-1.5 wide:px-2">
        {items.map(({ href, label, Icon }) => {
          const on = href === "/" ? path === "/" : !!path?.startsWith(href);
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={on ? "page" : undefined}
                className={`flex h-15 flex-col items-center justify-center gap-1 rounded-xl text-sm font-semibold short:h-12 short:gap-0 wide:h-17 ${on ? "text-route wide:bg-panel" : "text-muted hover:text-ink"}`}
              >
                <Icon className="size-6 short:size-5" aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
