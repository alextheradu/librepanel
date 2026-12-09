import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { getBalanceConfig } from "@/lib/config-file";
import { createUser, listUsers } from "@/lib/users";

export const GET = adminRoute(async (req) => {
  const params = req.nextUrl.searchParams;
  const [list, balance] = await Promise.all([
    listUsers({
      search: params.get("search") ?? undefined,
      limit: Number(params.get("limit")) || undefined,
      skip: Number(params.get("skip")) || undefined,
    }),
    getBalanceConfig().catch(() => null),
  ]);
  // null: librechat.yaml could not be read, so the panel does not know.
  return json({ ...list, balanceEnabled: balance?.enabled ?? null, startBalance: balance?.startBalance ?? null });
});

const CreateBody = z.object({
  email: z.string().min(3).max(320),
  name: z.string().max(200).optional(),
  username: z.string().max(80).optional(),
  password: z.string().min(8).max(128),
});

export const POST = adminRoute(async (req, _ctx, admin) => {
  const body = await readBody(req, CreateBody);
  const created = await createUser(body);
  audit(admin, "user.create", { target: created.email, balanceCreated: created.balanceCreated });
  return json(created, 201);
});
