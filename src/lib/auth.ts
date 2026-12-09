import { cookies } from "next/headers";
import type { ObjectId } from "mongodb";
import { env } from "./env";
import { HttpError } from "./errors";
import { collection, toObjectId } from "./mongo";
import {
  SESSION_TTL_SECONDS,
  createSessionToken,
  sessionCookieName,
  verifySessionToken,
} from "./session";

export type Admin = { id: string; oid: ObjectId; email: string; name: string };

/**
 * Authorizes the current request. The cookie proves identity; the database is
 * re-checked every time so a demoted, deleted, or password-reset admin loses
 * access immediately instead of when the cookie expires.
 */
export async function requireAdmin(): Promise<Admin> {
  const store = await cookies();
  const payload = verifySessionToken(store.get(sessionCookieName())?.value, env.sessionSecret);
  if (!payload) throw new HttpError(401, "Not signed in");

  const users = await collection("users");
  const oid = toObjectId(payload.uid);
  const user = await users.findOne(
    { _id: oid },
    { projection: { email: 1, name: 1, role: 1, credentialsChangedAt: 1 } },
  );
  if (!user) throw new HttpError(401, "Account no longer exists");
  if (user.role !== "ADMIN") throw new HttpError(403, "Admin role required");

  const changedAt = user.credentialsChangedAt instanceof Date ? user.credentialsChangedAt.getTime() : 0;
  if (changedAt > (payload.iat + 1) * 1000) {
    throw new HttpError(401, "Credentials changed, sign in again");
  }

  return { id: payload.uid, oid, email: String(user.email), name: String(user.name || user.email) };
}

export async function setSessionCookie(user: { uid: string; email: string; name: string }) {
  const store = await cookies();
  store.set(sessionCookieName(), createSessionToken(user, env.sessionSecret), {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.set(sessionCookieName(), "", {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
}
