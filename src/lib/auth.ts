import { cookies } from "next/headers";
import crypto from "crypto";
import type { UserRole } from "@/types";

const EPHEMERAL_SECRET_KEY = "__tutrackEphemeralSessionSecret";

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) return configured;

  const globalObj = globalThis as Record<string, unknown>;
  if (typeof globalObj[EPHEMERAL_SECRET_KEY] !== "string") {
    globalObj[EPHEMERAL_SECRET_KEY] = crypto.randomBytes(32).toString("hex");
    if (process.env.NODE_ENV === "production") {
      console.warn(
        "[auth] SESSION_SECRET belum diatur; menggunakan kunci sementara per-proses. Setel SESSION_SECRET di environment produksi."
      );
    }
  }
  return globalObj[EPHEMERAL_SECRET_KEY] as string;
}

const SESSION_COOKIE_NAME = "tutrack-session";
const SESSION_TTL_MINUTES = 24 * 60; // 24 hours

export interface SessionData {
  userId: string;
  role: UserRole;
  name: string;
  expiresAt: number;
}

function sign(payload: string): string {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("hex");
}

export function createSessionToken(userId: string, role: UserRole, name: string): string {
  const expiresAt = Date.now() + SESSION_TTL_MINUTES * 60 * 1000;
  const payload: SessionData = { userId, role, name, expiresAt };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = sign(encoded);
  return `${encoded}.${signature}`;
}

export function verifySessionToken(token: string): SessionData | null {
  if (!token) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSignature = sign(encoded);
  const sigBuf = Buffer.from(signature, "utf-8");
  const expectedBuf = Buffer.from(expectedSignature, "utf-8");
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as SessionData;

    if (
      !payload ||
      typeof payload.userId !== "string" ||
      typeof payload.role !== "string" ||
      typeof payload.expiresAt !== "number" ||
      payload.expiresAt < Date.now()
    ) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionData | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export function getSessionTokenFromRequest(request: Request): SessionData | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;

  const cookies = cookieHeader.split(";").map((c) => c.trim());
  const sessionCookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!sessionCookie) return null;

  const token = sessionCookie.substring(SESSION_COOKIE_NAME.length + 1);
  return verifySessionToken(token);
}

export const SESSION_CONFIG = {
  cookieName: SESSION_COOKIE_NAME,
  ttlSeconds: SESSION_TTL_MINUTES * 60,
};
