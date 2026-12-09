import { convertToModelMessages, createUIMessageStreamResponse, streamText, toUIMessageStream, type UIMessage } from "ai";
import { adminRoute } from "@/lib/api";
import { assistantOptions } from "@/lib/ai-tools";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";

export const POST = adminRoute(async (req, _ctx, admin) => {
  if (!env.aiConfigured) throw new HttpError(503, "AI_GATEWAY_API_KEY is not set on the panel service");
  if (!rateLimit(`chat:${admin.id}`, 40, 60_000).allowed) {
    throw new HttpError(429, "Too many assistant requests. Wait a minute.");
  }

  const body = (await req.json().catch(() => null)) as { messages?: UIMessage[] } | null;
  if (!body || !Array.isArray(body.messages)) throw new HttpError(400, "messages is required");

  const options = assistantOptions(admin);
  const result = streamText({
    // A plain "provider/model" string routes through the Vercel AI Gateway (AI_GATEWAY_API_KEY).
    model: env.aiModel,
    messages: await convertToModelMessages(body.messages, { tools: options.tools }),
    ...options,
  });

  return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream }) });
});
