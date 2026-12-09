import { adminRoute, json } from "@/lib/api";
import { env } from "@/lib/env";
import { getStackSummary } from "@/lib/stack";

export const GET = adminRoute(async () => {
  if (!env.dokployConfigured) return json({ configured: false });
  return json({ configured: true, ...(await getStackSummary()) });
});
