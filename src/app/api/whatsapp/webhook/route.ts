import { after } from "next/server";
import { handleMessage, validSignature, whatsappConfig, type WhatsappMessage } from "@/lib/server/whatsapp";

const seen = new Set<string>();

/** Verificação do webhook exigida pela Meta. */
export async function GET(req: Request) {
  const cfg = whatsappConfig();
  const q = new URL(req.url).searchParams;
  if (cfg && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === cfg.verifyToken)
    return new Response(q.get("hub.challenge") ?? "");
  return new Response("Não autorizado", { status: 403 });
}

type Payload = { entry?: { changes?: { value?: { messages?: WhatsappMessage[] } }[] }[] };

export async function POST(req: Request) {
  const cfg = whatsappConfig();
  if (!cfg) return new Response("WhatsApp não configurado", { status: 503 });
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get("x-hub-signature-256"), cfg.appSecret))
    return new Response("Assinatura inválida", { status: 401 });

  let payload: Payload;
  try {
    payload = JSON.parse(raw) as Payload;
  } catch {
    return new Response("JSON inválido", { status: 400 });
  }
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const origin = process.env.APP_URL || `https://${host}`;
  const messages = (payload.entry ?? []).flatMap((e) => (e.changes ?? []).flatMap((c) => c.value?.messages ?? []));

  // A Meta reenvia se demorarmos: confirma já e responde depois, sem repetir mensagens.
  after(async () => {
    for (const msg of messages) {
      if (seen.has(msg.id)) continue;
      seen.add(msg.id);
      if (seen.size > 1000) seen.delete(seen.values().next().value as string);
      try {
        await handleMessage(cfg, msg, origin);
      } catch (err) {
        console.error("WhatsApp:", err);
      }
    }
  });
  return Response.json({ ok: true });
}
