import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { deployCompose, getCompose, listDeployments } from "@/lib/dokploy";
import { env } from "@/lib/env";

export const GET = adminRoute(async () => {
  if (!env.dokployConfigured) return json({ configured: false });
  const [compose, deployments] = await Promise.all([getCompose(), listDeployments(10)]);
  return json({
    configured: true,
    compose: { name: compose.name, appName: compose.appName, status: compose.composeStatus, sourceType: compose.sourceType },
    deployments,
  });
});

const Body = z.object({
  /** The UI sends this only after the admin accepts the confirmation dialog. */
  confirm: z.literal(true),
  reason: z.string().max(200).optional(),
});

export const POST = adminRoute(async (req, _ctx, admin) => {
  const { reason } = await readBody(req, Body);
  await deployCompose(`LibrePanel: ${reason?.trim() || "apply changes"}`, `Triggered by ${admin.email}`);
  audit(admin, "deploy", { reason });
  return json({ queued: true });
});
