import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { readAuthSettings, updateAuthSettings } from "@/lib/auth-settings";
import { env } from "@/lib/env";

export const GET = adminRoute(async () => {
  if (!env.dokployConfigured) return json({ configured: false });
  return json({ configured: true, ...(await readAuthSettings()) });
});

const Body = z.object({ updates: z.record(z.string(), z.string().max(2000).nullable()) });

/** Saves env vars to Dokploy. Nothing takes effect until the stack is redeployed. */
export const PUT = adminRoute(async (req, _ctx, admin) => {
  const { updates } = await readBody(req, Body);
  const result = await updateAuthSettings(updates);
  // Key names only: values may be secrets.
  audit(admin, "auth-settings.save", { keys: result.keys, changed: result.changed });
  return json(result);
});
