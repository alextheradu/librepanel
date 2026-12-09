import { adminRoute, json } from "@/lib/api";
import { getUsage } from "@/lib/usage";

export const GET = adminRoute(async (req) => {
  const params = req.nextUrl.searchParams;
  return json(
    await getUsage({
      days: Number(params.get("days")) || 30,
      userId: params.get("userId") || undefined,
    }),
  );
});
