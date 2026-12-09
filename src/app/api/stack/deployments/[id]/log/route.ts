import { adminRoute, audit, json } from "@/lib/api";
import { HttpError } from "@/lib/errors";
import { readDeploymentLog } from "@/lib/stack";

type Ctx = RouteContext<"/api/stack/deployments/[id]/log">;

export const GET = adminRoute<Ctx>(async (req, ctx, admin) => {
  const { id } = await ctx.params;
  const tail = Number(req.nextUrl.searchParams.get("tail") ?? 300);
  if (!Number.isInteger(tail) || tail < 1 || tail > 5000) throw new HttpError(400, "tail must be between 1 and 5000");
  const log = await readDeploymentLog(id, tail);
  audit(admin, "stack.deploy-log", { deploymentId: id });
  return json({ deploymentId: id, log });
});
