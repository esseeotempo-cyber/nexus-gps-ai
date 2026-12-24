import type { Direction, ManeuverKind } from "@/lib/types";

const PATHS: Record<Direction, string> = {
  straight: "M24 42V10M13 20 24 8l11 12",
  "slight-right": "M18 42V28c0-5 2-8 5-11l8-8M19 9h13v13",
  right: "M14 42V24c0-5 3-8 8-8h15M27 5l12 11-12 11",
  "sharp-right": "M14 42V14c0-4 3-6 6-3l15 17M37 13v17H20",
  "slight-left": "M30 42V28c0-5-2-8-5-11l-8-8M29 9H16v13",
  left: "M34 42V24c0-5-3-8-8-8H11M21 5 9 16l12 11",
  "sharp-left": "M34 42V14c0-4-3-6-6-3L13 28M11 13v17h17",
  uturn: "M34 42V18a10 10 0 0 0-20 0v16M4 24l10 12 10-12",
};

/** Setas próprias com traço de placa de trânsito. */
export default function ManeuverIcon({
  kind = "turn",
  dir,
  exit,
  className = "size-12",
}: {
  kind?: ManeuverKind;
  dir: Direction;
  exit?: number;
  className?: string;
}) {
  const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 5.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      {kind === "arrive" || kind === "stop" ? (
        <>
          <path d="M24 44S39 28 39 18a15 15 0 0 0-30 0c0 10 15 26 15 26Z" {...stroke} strokeWidth={4.5} />
          <circle cx="24" cy="18" r="5" fill="currentColor" />
        </>
      ) : kind === "roundabout" ? (
        <>
          <path d="M24 44v-9M24 35a12 12 0 1 1 12-12h7M37 15l7 8-7 8" {...stroke} strokeWidth={5} />
          {exit ? (
            <text x="24" y="28.5" textAnchor="middle" fontSize="15" fontWeight="800" fill="currentColor">
              {exit}
            </text>
          ) : null}
        </>
      ) : (
        <path d={PATHS[dir]} {...stroke} />
      )}
    </svg>
  );
}
