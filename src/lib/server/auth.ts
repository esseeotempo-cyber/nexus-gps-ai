import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lt } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from "@/lib/settings";
import { HttpError } from "./http";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const COOKIE = "nexus_session";
const DAYS = 30;

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  settings: Settings;
  whatsappPhone: string | null;
  createdAt: Date;
};

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  const expected = Buffer.from(hash ?? "", "hex");
  const actual = await scrypt(password, Buffer.from(salt ?? "", "hex"), 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

async function cookieOptions() {
  const proto = (await headers()).get("x-forwarded-proto") ?? "http";
  const https = proto.split(",")[0].trim() === "https";
  // Em HTTPS o app pode estar em um iframe; as escritas são protegidas por cabeçalho próprio.
  return https
    ? ({ httpOnly: true, secure: true, sameSite: "none", partitioned: true, path: "/" } as const)
    : ({ httpOnly: true, secure: false, sameSite: "lax", path: "/" } as const);
}

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + DAYS * 864e5);
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.insert(sessions).values({ tokenHash: sha(token), userId, expiresAt });
  (await cookies()).set(COOKIE, token, { ...(await cookieOptions()), expires: expiresAt });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, sha(token)));
  jar.set(COOKIE, "", { ...(await cookieOptions()), maxAge: 0 });
}

function isMissingTable(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "42P01";
}

export async function getUser(): Promise<SessionUser | null> {
  // Sem PostgreSQL não há contas. Sem sessão válida, o visitante é anônimo: nunca um usuário compartilhado.
  if (!process.env.DATABASE_URL) return null;
  try {
    const token = (await cookies()).get(COOKIE)?.value;
    if (!token) return null;
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        settings: users.settings,
        whatsappPhone: users.whatsappPhone,
        createdAt: users.createdAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, sha(token)), gt(sessions.expiresAt, new Date())));
    return row ? { ...row, settings: normalizeSettings(row.settings) } : null;
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
  return user;
}
