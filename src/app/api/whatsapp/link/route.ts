import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError } from "@/lib/server/http";
import { whatsappConfig } from "@/lib/server/whatsapp";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  if (!whatsappConfig()) throw new HttpError(503, "O WhatsApp Business ainda não foi configurado neste servidor.");
  const code = `NEXUS-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;
  await db.update(users).set({ whatsappCode: code }).where(eq(users.id, user.id));
  return Response.json({ code });
});

export const DELETE = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  await db
    .update(users)
    .set({ whatsappPhone: null, whatsappCode: null, whatsappLat: null, whatsappLng: null })
    .where(eq(users.id, user.id));
  return Response.json({ ok: true });
});
