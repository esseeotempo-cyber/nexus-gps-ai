import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { loginSchema } from "@/lib/schemas";
import { createSession, verifyPassword } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, rateLimit, readBody } from "@/lib/server/http";

// Hash fictício: mantém o tempo de resposta igual quando o e-mail não existe.
const DUMMY = `${"0".repeat(32)}:${"0".repeat(128)}`;

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  rateLimit(req, "login", 12, 300);
  const body = await readBody(req, loginSchema);
  const [user] = await db.select().from(users).where(eq(users.email, body.email));
  const ok = await verifyPassword(body.password, user?.passwordHash ?? DUMMY);
  if (!user || !ok) throw new HttpError(401, "E-mail ou senha incorretos.");
  await createSession(user.id);
  return Response.json({ ok: true });
});
