import bcrypt from "bcryptjs";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin, audit, clientIp, errorResponse, json, readBody } from "@/lib/api";
import { setSessionCookie } from "@/lib/auth";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/errors";
import { collection } from "@/lib/mongo";
import { clearRateLimit, rateLimit } from "@/lib/rate-limit";

const Body = z.object({ email: z.string().min(1).max(320), password: z.string().min(1).max(128) });

const WINDOW_MS = 15 * 60 * 1000;
const GENERIC = "Wrong email or password, or the account is not an admin";

// Compared against when the account does not exist, so response time does not reveal which emails do.
let dummyHash: string | undefined;

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    void env.sessionSecret; // fail early and clearly when the secret is missing or too short
    const body = await readBody(req, Body);
    const email = body.email.trim().toLowerCase();

    const ip = clientIp(req);
    const limits = [rateLimit(`login:ip:${ip}`, 20, WINDOW_MS), rateLimit(`login:email:${email}`, 8, WINDOW_MS)];
    const blocked = limits.find((l) => !l.allowed);
    if (blocked) {
      throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil(blocked.retryAfterSeconds / 60)} min.`);
    }

    const users = await collection("users");
    const user = await users.findOne({ email }, { projection: { email: 1, name: 1, role: 1, password: 1 } });

    dummyHash ??= await bcrypt.hash("librepanel-timing-dummy", 10);
    const hash = typeof user?.password === "string" && user.password ? user.password : dummyHash;
    const passwordOk = await bcrypt.compare(body.password, hash);

    if (!user || !passwordOk || hash === dummyHash || user.role !== "ADMIN") {
      audit({ email }, "login.failed", { ip });
      throw new HttpError(401, GENERIC);
    }

    clearRateLimit(`login:email:${email}`);
    await setSessionCookie({ uid: String(user._id), email, name: String(user.name || email) });
    audit({ email }, "login.ok", { ip });
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
