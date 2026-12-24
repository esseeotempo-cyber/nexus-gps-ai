import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { places } from "@/db/schema";
import { placeSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, readBody } from "@/lib/server/http";

export const GET = handle(async () => {
  const user = await requireUser();
  return Response.json(await db.select().from(places).where(eq(places.userId, user.id)).orderBy(desc(places.createdAt)));
});

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  const body = await readBody(req, placeSchema);
  const [row] = await db.insert(places).values({ ...body, userId: user.id }).returning();
  return Response.json(row, { status: 201 });
});
