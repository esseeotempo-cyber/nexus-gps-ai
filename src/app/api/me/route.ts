import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { mePatchSchema } from "@/lib/schemas";
import { destroySession, requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, readBody } from "@/lib/server/http";

export const PATCH = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  const body = await readBody(req, mePatchSchema);
  const settings = { ...user.settings, ...body.settings };
  await db
    .update(users)
    .set({ name: body.name ?? user.name, settings })
    .where(eq(users.id, user.id));
  return Response.json({ settings });
});

/** LGPD, art. 18: eliminação de todos os dados. As tabelas filhas caem em cascata. */
export const DELETE = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  await destroySession();
  await db.delete(users).where(eq(users.id, user.id));
  return Response.json({ ok: true });
});
