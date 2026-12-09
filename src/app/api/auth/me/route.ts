import { adminRoute, json } from "@/lib/api";
import { env } from "@/lib/env";

export const GET = adminRoute(async (_req, _ctx, admin) =>
  json({
    id: admin.id,
    email: admin.email,
    name: admin.name,
    features: { ai: env.aiConfigured, aiModel: env.aiModel, dokploy: env.dokployConfigured },
  }),
);
