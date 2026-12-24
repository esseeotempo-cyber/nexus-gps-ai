import { eq } from "drizzle-orm";
import { db } from "@/db";
import { drives } from "@/db/schema";
import { driveSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, HttpError, readBody } from "@/lib/server/http";

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  if (!user.settings.recordDrives) throw new HttpError(403, "A gravação de viagens está desativada.");
  const body = await readBody(req, driveSchema);
  await db.insert(drives).values({ ...body, userId: user.id });
  return Response.json({ ok: true }, { status: 201 });
});

export const DELETE = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  await db.delete(drives).where(eq(drives.userId, user.id));
  return Response.json({ ok: true });
});
