import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import type { z } from "zod";
import { requireAdmin, type Admin } from "./auth";
import { HttpError, errorMessage } from "./errors";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function errorResponse(e: unknown): Response {
  // Next.js signals "this route is dynamic" by rejecting request APIs such as
  // cookies() while it probes routes at build time. Those are not failures.
  unstable_rethrow(e);
  if (e instanceof HttpError) {
    return json({ error: e.message, details: e.details }, e.status);
  }
  console.error("[librepanel] unhandled error:", e);
  const message = errorMessage(e);
  // Connection problems are the most common operational failure; say so plainly.
  if (/ECONNREFUSED|ENOTFOUND|Server selection timed out|MongoServerSelectionError/i.test(message)) {
    return json({ error: "Cannot reach MongoDB. Check MONGO_URI and the compose network." }, 503);
  }
  return json({ error: "Internal error. See the panel container logs." }, 500);
}

/**
 * CSRF defence in depth on top of the SameSite=Strict cookie: state-changing
 * requests must come from this site's own origin.
 */
export function assertSameOrigin(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "")
    .split(",")[0]
    .trim();
  let originHost = "";
  try {
    originHost = origin ? new URL(origin).host : "";
  } catch {
    originHost = "";
  }
  if (!originHost || !host || originHost !== host) {
    throw new HttpError(403, "Cross-origin request rejected");
  }
}

type AdminHandler<C> = (req: NextRequest, ctx: C, admin: Admin) => Promise<Response> | Response;

/** Wraps a route handler with origin check, admin authorization, and JSON error mapping. */
export function adminRoute<C = unknown>(handler: AdminHandler<C>) {
  return async (req: NextRequest, ctx: C): Promise<Response> => {
    try {
      assertSameOrigin(req);
      const admin = await requireAdmin();
      return await handler(req, ctx, admin);
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export async function readBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Request body must be JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
      .join("; ");
    throw new HttpError(400, message);
  }
  return parsed.data;
}

/** One JSON line per write, so `docker logs` is a usable audit trail. */
export function audit(admin: Pick<Admin, "email">, action: string, detail: Record<string, unknown> = {}) {
  console.log(
    JSON.stringify({ audit: true, at: new Date().toISOString(), admin: admin.email, action, ...detail }),
  );
}

export function clientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "unknown"
  );
}
