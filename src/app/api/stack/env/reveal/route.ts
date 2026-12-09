import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { revealEnvVar } from "@/lib/stack";

const Body = z.object({ key: z.string().min(1).max(200) });

/** POST, not GET: revealing a secret is a deliberate, logged act and must not be cacheable or prefetchable. */
export const POST = adminRoute(async (req, _ctx, admin) => {
  const { key } = await readBody(req, Body);
  const value = await revealEnvVar(key);
  audit(admin, "stack.env.reveal", { key });
  return json({ key, value });
});
