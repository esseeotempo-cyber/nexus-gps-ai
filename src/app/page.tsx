import { desc, eq } from "drizzle-orm";
import Navigator from "@/components/Navigator";
import { db } from "@/db";
import { places } from "@/db/schema";
import { getUser } from "@/lib/server/auth";
import { learnedLead, recentDrives } from "@/lib/server/driving";
import type { PlaceHit } from "@/lib/types";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

function isMissingTable(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "42P01";
}

function point(value: unknown, name: unknown): PlaceHit | null {
  if (typeof value !== "string") return null;
  const [lat, lng] = value.split(",").map(Number);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  return { id: value, name: typeof name === "string" && name ? name.slice(0, 120) : "Ponto no mapa", detail: "", lat, lng };
}

export default async function HomePage({ searchParams }: { searchParams: Search }) {
  const [q, user] = await Promise.all([searchParams, getUser()]);
  const [saved, rows] = user
    ? await Promise.all([
        db.select().from(places).where(eq(places.userId, user.id)).orderBy(desc(places.updatedAt)).limit(20),
        recentDrives(user.id),
      ]).catch((error: unknown) => {
        if (isMissingTable(error)) return [[], []] as [never[], never[]];
        throw error;
      })
    : [[], []];
  return (
    <Navigator
      user={user && { name: user.name, settings: user.settings }}
      saved={saved.map(({ id, name, category, address, lat, lng }) => ({ id, name, category, address, lat, lng }))}
      learnedLead={user?.settings.recordDrives ? learnedLead(rows) : 1}
      initial={{
        origin: point(q.from, q.fromName),
        destination: point(q.to, q.name),
        avoidTolls: q.tolls === "0",
        avoidHighways: q.highways === "0",
      }}
    />
  );
}
