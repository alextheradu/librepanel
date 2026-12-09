import { adminRoute, json } from "@/lib/api";
import { listSessions } from "@/lib/users";

type Ctx = RouteContext<"/api/users/[id]/sessions">;

export const GET = adminRoute<Ctx>(async (_req, ctx) => json({ sessions: await listSessions((await ctx.params).id) }));
