import { z } from "zod";
import { getUser } from "@/lib/server/auth";
import { askCopilot, copilotContextSchema } from "@/lib/server/copilot";
import { assertSameApp, handle, rateLimit, readBody } from "@/lib/server/http";

const schema = z.object({
  message: z.string().trim().min(1, "Escreva ou fale uma pergunta.").max(500, "Pergunta muito longa."),
  context: copilotContextSchema,
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) }))
    .max(12)
    .default([]),
});

export const POST = handle(async (req: Request) => {
  assertSameApp(req);
  rateLimit(req, "copilot", 25);
  const body = await readBody(req, schema);
  const user = await getUser();
  return Response.json(await askCopilot(body.message, body.context, user?.id ?? null, body.history));
});
