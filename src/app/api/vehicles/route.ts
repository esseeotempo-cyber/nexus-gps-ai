import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { vehicles } from "@/db/schema";
import { vehicleSchema } from "@/lib/schemas";
import { requireUser } from "@/lib/server/auth";
import { assertSameApp, handle, readBody } from "@/lib/server/http";

export const GET = handle(async () => {
  const user = await requireUser();
  return Response.json(await db.select().from(vehicles).where(eq(vehicles.userId, user.id)).orderBy(desc(vehicles.createdAt)));
});

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  const user = await requireUser();
  const body = await readBody(req, vehicleSchema);
  const [vehicle] = await db.insert(vehicles).values({ ...body, userId: user.id }).returning();
  return Response.json(vehicle, { status: 201 });
});
