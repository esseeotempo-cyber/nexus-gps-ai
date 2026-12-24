import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { trips } from "@/db/schema";
import { tripSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, readBody } from "@/lib/server/http";

export const GET = handle(async () => {
  const user = await requireUser();
  return Response.json(await db.select().from(trips).where(eq(trips.userId, user.id)).orderBy(desc(trips.createdAt)));
});

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  const body = await readBody(req, tripSchema);
  const [row] = await db.insert(trips).values({ ...body, departAt: body.departAt ? new Date(body.departAt) : null, userId: user.id }).returning();
  return Response.json(row, { status: 201 });
});
