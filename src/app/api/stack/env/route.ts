import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { listEnvVars, setEnvVars } from "@/lib/stack";

export const GET = adminRoute(async () => json(await listEnvVars()));

const Body = z.object({
  /** null removes a variable. */
  updates: z.record(z.string().min(1).max(200), z.string().max(20_000).nullable()),
  /** Hash of the env text the editor loaded; rejects the save if it changed since. */
  expectedHash: z.string().optional(),
});

export const PUT = adminRoute(async (req, _ctx, admin) => {
  const body = await readBody(req, Body);
  const result = await setEnvVars(body.updates, body.expectedHash);
  // Names only: values never go to the log.
  if (result.changed) audit(admin, "stack.env.save", { added: result.added, updated: result.updated, removed: result.removed });
  return json(result);
});
