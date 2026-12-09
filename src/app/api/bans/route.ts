import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { listBans, removeBan } from "@/lib/users";

export const GET = adminRoute(async () => json({ bans: await listBans() }));

const Body = z.object({ key: z.string().min(1).max(100) });

export const DELETE = adminRoute(async (req, _ctx, admin) => {
  const { key } = await readBody(req, Body);
  const result = await removeBan(key);
  audit(admin, "ban.remove", { key, removed: result.removed });
  return json(result);
});
