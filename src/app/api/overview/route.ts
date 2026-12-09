import { adminRoute, json } from "@/lib/api";
import { getAttention } from "@/lib/attention";
import { getBalanceConfig } from "@/lib/config-file";
import { env } from "@/lib/env";
import { collection } from "@/lib/mongo";
import { listServices } from "@/lib/stack";
import { getUsage } from "@/lib/usage";

export const GET = adminRoute(async () => {
  const users = await collection("users");
  const balances = await collection("balances");
  const [userCount, adminCount, usage, balanceTotal, balance, attention] = await Promise.all([
    users.countDocuments({}),
    users.countDocuments({ role: "ADMIN" }),
    getUsage({ days: 30 }),
    balances.aggregate([{ $group: { _id: null, credits: { $sum: "$tokenCredits" } } }]).toArray(),
    getBalanceConfig().catch(() => null),
    getAttention(() => listServices()).catch(() => []),
  ]);
  return json({
    userCount,
    adminCount,
    outstandingCredits: Number(balanceTotal[0]?.credits ?? 0),
    balanceEnabled: balance?.enabled ?? null,
    attention,
    usage: { totals: usage.totals, byDay: usage.byDay, topUsers: usage.byUser.slice(0, 5), topModels: usage.byModel.slice(0, 5) },
    integrations: {
      dokploy: env.dokployConfigured,
      ai: env.aiConfigured,
      config: Boolean(process.env.LIBRECHAT_YAML_PATH),
    },
  });
});
