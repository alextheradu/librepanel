import { adminRoute, json } from "@/lib/api";
import { listConversations } from "@/lib/chats";

export const GET = adminRoute(async (req) => {
  const params = req.nextUrl.searchParams;
  return json(
    await listConversations({
      userId: params.get("user") ?? undefined,
      search: params.get("search") ?? undefined,
      limit: Number(params.get("limit")) || undefined,
      skip: Number(params.get("skip")) || undefined,
    }),
  );
});
