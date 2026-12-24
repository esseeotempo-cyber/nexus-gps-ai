import { db } from "@/db";
import { users } from "@/db/schema";
import { registerSchema } from "@/lib/schemas";
import { createSession, hashPassword } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, rateLimit, readBody } from "@/lib/server/http";
import { DEFAULT_SETTINGS } from "@/lib/settings";

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  rateLimit(req, "register", 10, 600);
  const body = await readBody(req, registerSchema);
  const [user] = await db
    .insert(users)
    .values({
      name: body.name,
      email: body.email,
      passwordHash: await hashPassword(body.password),
      settings: DEFAULT_SETTINGS,
    })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  if (!user) throw new HttpError(409, "Já existe uma conta com esse e-mail. Entre com sua senha.");
  await createSession(user.id);
  return Response.json({ ok: true }, { status: 201 });
});
