import { adminRoute, json } from "@/lib/api";
import { readComposeBackup } from "@/lib/stack";

type Ctx = RouteContext<"/api/stack/compose/backups/[name]">;

export const GET = adminRoute<Ctx>(async (_req, ctx) => {
  const { name } = await ctx.params;
  return json({ name, text: await readComposeBackup(name) });
});
