import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { stackAction } from "@/lib/stack";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  /** Stopping takes the panel down too, so the admin has to type the word. */
  z.object({ action: z.literal("stop"), confirmText: z.literal("stop") }),
]);

export const POST = adminRoute(async (req, _ctx, admin) => {
  const body = await readBody(req, Body);
  const result = await stackAction(body.action);
  audit(admin, `stack.${body.action}`, { deferred: result.deferred });
  return json(result);
});
