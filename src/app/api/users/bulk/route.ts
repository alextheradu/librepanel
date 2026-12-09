import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { adjustBalance } from "@/lib/balances";
import { errorMessage } from "@/lib/errors";
import { usdToCredits } from "@/lib/money";
import { banUser, revokeSessions, unbanUser } from "@/lib/users";

const ids = z.array(z.string().regex(/^[0-9a-f]{24}$/i)).min(1).max(200);

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ban"), ids, hours: z.number().positive().max(24 * 365 * 10).nullable() }),
  z.object({ action: z.literal("unban"), ids }),
  z.object({ action: z.literal("signout"), ids }),
  z.object({
    action: z.literal("adjustBalance"),
    ids,
    deltaUsd: z.number().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, "Amount must not be zero"),
  }),
]);

/**
 * One action applied to many users. Each user is handled on its own, so one
 * failure (for example "you cannot ban yourself") does not stop the rest.
 */
export const POST = adminRoute(async (req, _ctx, admin) => {
  const body = await readBody(req, Body);
  const unique = [...new Set(body.ids.map((id) => id.toLowerCase()))];
  const failed: Array<{ id: string; error: string }> = [];
  let ok = 0;
  for (const id of unique) {
    try {
      switch (body.action) {
        case "ban":
          await banUser(id, body.hours === null ? null : body.hours * 3_600_000, admin.id);
          break;
        case "unban":
          await unbanUser(id);
          break;
        case "signout":
          await revokeSessions(id);
          break;
        case "adjustBalance":
          await adjustBalance(id, usdToCredits(body.deltaUsd));
          break;
      }
      ok++;
    } catch (e) {
      failed.push({ id, error: errorMessage(e) });
    }
  }
  audit(admin, "user.bulk", {
    bulkAction: body.action,
    ...(body.action === "ban" ? { hours: body.hours } : {}),
    ...(body.action === "adjustBalance" ? { deltaUsd: body.deltaUsd } : {}),
    count: unique.length,
    ok,
    failed: failed.length,
  });
  return json({ ok, failed });
});
