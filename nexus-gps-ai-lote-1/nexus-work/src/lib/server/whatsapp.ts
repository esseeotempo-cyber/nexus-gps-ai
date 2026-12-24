import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { normalizeSettings } from "@/lib/settings";
import { askCopilot, plain } from "./copilot";
import { fetchJson } from "./http";

export type WhatsappConfig = { token: string; phoneId: string; verifyToken: string; appSecret: string };

/** WhatsApp Cloud API oficial. Só ativa com as quatro credenciais presentes. */
export function whatsappConfig(): WhatsappConfig | null {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  return token && phoneId && verifyToken && appSecret ? { token, phoneId, verifyToken, appSecret } : null;
}

export function validSignature(body: string, header: string | null, secret: string): boolean {
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const received = Buffer.from(header ?? "");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export type WhatsappMessage = {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  location?: { latitude: number; longitude: number };
};

async function send(cfg: WhatsappConfig, to: string, body: string) {
  const version = process.env.WHATSAPP_API_VERSION ?? "v23.0";
  await fetchJson(`https://graph.facebook.com/${version}/${cfg.phoneId}/messages`, {
    headers: { Authorization: `Bearer ${cfg.token}` },
    body: { messaging_product: "whatsapp", to, type: "text", text: { body: body.slice(0, 4000), preview_url: false } },
  });
}

export async function handleMessage(cfg: WhatsappConfig, msg: WhatsappMessage, origin: string) {
  const reply = (text: string) => send(cfg, msg.from, text);
  const text = msg.text?.body.trim() ?? "";

  const code = text.toUpperCase().match(/NEXUS-[A-Z0-9]{8}/)?.[0];
  if (code) {
    const [target] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.whatsappCode, code));
    if (!target) return reply("Código inválido ou já usado. Gere outro em Conta, no NEXUS GPS.");
    await db.update(users).set({ whatsappPhone: null }).where(eq(users.whatsappPhone, msg.from));
    await db.update(users).set({ whatsappPhone: msg.from, whatsappCode: null }).where(eq(users.id, target.id));
    return reply(
      `Conta conectada, ${target.name.split(" ")[0]}. Envie sua localização por aqui e depois pergunte, por exemplo: "melhor caminho para Criciúma". Para desconectar e apagar a localização, envie PARAR.`,
    );
  }

  const [user] = await db.select().from(users).where(eq(users.whatsappPhone, msg.from));
  if (!user) return reply("Este número ainda não está conectado. Abra o NEXUS GPS, vá em Conta e gere um código de conexão.");

  if (/^(parar|sair|desconectar)$/.test(plain(text))) {
    await db
      .update(users)
      .set({ whatsappPhone: null, whatsappLat: null, whatsappLng: null })
      .where(eq(users.id, user.id));
    return reply("Número desconectado e localização apagada.");
  }
  if (msg.location) {
    await db
      .update(users)
      .set({ whatsappLat: msg.location.latitude, whatsappLng: msg.location.longitude })
      .where(eq(users.id, user.id));
    return reply("Localização recebida. Para onde vamos?");
  }
  if (!text) return reply("Por enquanto entendo texto e localização. Envie sua pergunta escrita.");
  if (user.whatsappLat === null || user.whatsappLng === null)
    return reply("Envie primeiro sua localização pelo clipe de anexos do WhatsApp. Uso apenas a última que você mandar.");

  const settings = normalizeSettings(user.settings);
  const result = await askCopilot(
    text,
    {
      position: [user.whatsappLng, user.whatsappLat],
      positionSource: "whatsapp",
      avoidTolls: settings.avoidTolls,
      avoidHighways: settings.avoidHighways,
      profile: settings.profile,
      speedKmh: 0,
      trip: null,
    },
    user.id,
  );
  const route = result.actions.find((a) => a.type === "routes");
  const link = route
    ? `\n\nAbrir no NEXUS GPS: ${origin}/?to=${route.destination.lat},${route.destination.lng}&name=${encodeURIComponent(route.destination.name)}`
    : "";
  return reply(result.reply + link);
}
