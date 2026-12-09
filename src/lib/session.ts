import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Stateless signed session token: base64url(JSON payload) + "." + HMAC-SHA256.
 * Kept free of Next.js imports so both the proxy and route handlers can use it.
 */

export type SessionPayload = {
  uid: string;
  email: string;
  name: string;
  /** Issued-at, epoch seconds. */
  iat: number;
  /** Expiry, epoch seconds. */
  exp: number;
};

export const SESSION_TTL_SECONDS = 60 * 60 * 8;

/** `__Host-` pins the cookie to this exact host over HTTPS; plain name for local http dev. */
export function sessionCookieName(): string {
  return process.env.NODE_ENV === "production" ? "__Host-lp_session" : "lp_session";
}

function sign(data: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(data).digest();
}

export function createSessionToken(
  user: { uid: string; email: string; name: string },
  secret: string,
  now = Date.now(),
): string {
  const iat = Math.floor(now / 1000);
  const payload: SessionPayload = { ...user, iat, exp: iat + SESSION_TTL_SECONDS };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, secret).toString("base64url")}`;
}

export function verifySessionToken(
  token: string | undefined,
  secret: string | undefined,
  now = Date.now(),
): SessionPayload | null {
  if (!token || !secret || secret.length < 32) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = sign(body, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (typeof payload.uid !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp * 1000 <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Separate key for AI tool-approval signatures, derived so one secret is enough to configure. */
export function deriveSecret(secret: string, purpose: string): string {
  return createHmac("sha256", secret).update(`librepanel:${purpose}`).digest("base64url");
}
