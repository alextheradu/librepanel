import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { listServices, serviceAction } from "@/lib/stack";

export const GET = adminRoute(async () => json({ services: await listServices() }));

const Body = z.object({
  service: z.string().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/, "Invalid service name"),
  action: z.enum(["restart", "stop", "start"]),
});

export const POST = adminRoute(async (req, _ctx, admin) => {
  const { service, action } = await readBody(req, Body);
  const result = await serviceAction(service, action);
  audit(admin, `stack.service.${action}`, { service, containers: result.containers, deferred: result.deferred });
  return json(result);
});
