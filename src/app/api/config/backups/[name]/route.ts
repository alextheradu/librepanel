import { adminRoute, json } from "@/lib/api";
import { readBackup } from "@/lib/config-file";

type Ctx = RouteContext<"/api/config/backups/[name]">;

export const GET = adminRoute<Ctx>(async (_req, ctx) => {
  const { name } = await ctx.params;
  return json({ name, text: await readBackup(name) });
});
