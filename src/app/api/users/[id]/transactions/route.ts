import { adminRoute, json } from "@/lib/api";
import { listTransactions } from "@/lib/balances";

type Ctx = RouteContext<"/api/users/[id]/transactions">;

export const GET = adminRoute<Ctx>(async (req, ctx) => {
  const params = req.nextUrl.searchParams;
  return json(
    await listTransactions((await ctx.params).id, {
      limit: Number(params.get("limit")) || undefined,
      skip: Number(params.get("skip")) || undefined,
    }),
  );
});
