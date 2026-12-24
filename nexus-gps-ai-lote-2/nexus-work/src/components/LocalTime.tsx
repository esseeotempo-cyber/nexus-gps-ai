"use client";

import { fmtDateTime } from "@/lib/format";

/** Data no fuso do aparelho; o servidor pode estar em outro. */
export default function LocalTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {fmtDateTime(iso)}
    </time>
  );
}
