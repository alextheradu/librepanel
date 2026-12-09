import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { getBalance, setBalance } from "@/lib/balances";
import { usdToCredits } from "@/lib/money";

type Ctx = RouteContext<"/api/users/[id]/balance">;

export const GET = adminRoute<Ctx>(async (_req, ctx) => json(await getBalance((await ctx.params).id)));

const Body = z.object({ usd: z.number().min(0).max(1_000_000) });

export const PUT = adminRoute<Ctx>(async (req, ctx, admin) => {
  const { id } = await ctx.params;
  const { usd } = await readBody(req, Body);
  const balance = await setBalance(id, usdToCredits(usd));
  audit(admin, "balance.set", { target: id, usd, tokenCredits: balance.tokenCredits });
  return json(balance);
});
