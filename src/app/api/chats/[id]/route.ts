import { adminRoute, audit, json } from "@/lib/api";
import { deleteConversation, getConversation } from "@/lib/chats";

type Ctx = RouteContext<"/api/chats/[id]">;

export const GET = adminRoute<Ctx>(async (_req, ctx, admin) => {
  const thread = await getConversation((await ctx.params).id);
  // Reading someone's chat is the most privacy-sensitive thing the panel does: every view is logged.
  audit(admin, "chat.view", {
    conversationId: thread.conversation.conversationId,
    owner: thread.conversation.user?.email ?? thread.conversation.userId,
  });
  return json(thread);
});

export const DELETE = adminRoute<Ctx>(async (_req, ctx, admin) => {
  const result = await deleteConversation((await ctx.params).id);
  audit(admin, "chat.delete", { conversationId: result.conversationId, owner: result.userId, deleted: result.deleted });
  return json(result);
});
