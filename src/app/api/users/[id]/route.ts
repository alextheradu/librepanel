import { z } from "zod";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { HttpError } from "@/lib/errors";
import { banUser, deleteUser, getUser, resetPassword, setRole, unbanUser } from "@/lib/users";

type Ctx = RouteContext<"/api/users/[id]">;

export const GET = adminRoute<Ctx>(async (_req, ctx) => json(await getUser((await ctx.params).id)));

const PatchBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("role"), role: z.enum(["ADMIN", "USER"]) }),
  z.object({ action: z.literal("password"), password: z.string().min(8).max(128) }),
  z.object({
    action: z.literal("ban"),
    /** Hours; null bans until an admin lifts it. */
    hours: z.number().positive().max(24 * 365 * 10).nullable(),
  }),
  z.object({ action: z.literal("unban") }),
]);

export const PATCH = adminRoute<Ctx>(async (req, ctx, admin) => {
  const { id } = await ctx.params;
  const body = await readBody(req, PatchBody);
  switch (body.action) {
    case "role": {
      const result = await setRole(id, body.role, admin.id);
      audit(admin, "user.role", { target: id, role: body.role });
      return json(result);
    }
    case "password": {
      const result = await resetPassword(id, body.password);
      audit(admin, "user.password", { target: id, ...result });
      return json(result);
    }
    case "ban": {
      const result = await banUser(id, body.hours === null ? null : body.hours * 3_600_000, admin.id);
      audit(admin, "user.ban", { target: result.email, expiresAt: result.expiresAt });
      return json(result);
    }
    case "unban": {
      const result = await unbanUser(id);
      audit(admin, "user.unban", { target: id });
      return json(result);
    }
  }
});

const DeleteBody = z.object({
  /** Typed by the admin as a deliberate confirmation. */
  confirmEmail: z.string(),
  deleteTransactions: z.boolean().default(false),
});

export const DELETE = adminRoute<Ctx>(async (req, ctx, admin) => {
  const { id } = await ctx.params;
  const body = await readBody(req, DeleteBody);
  const user = await getUser(id);
  if (body.confirmEmail.trim().toLowerCase() !== user.email) {
    throw new HttpError(400, "The confirmation email does not match this user");
  }
  const result = await deleteUser(id, { deleteTransactions: body.deleteTransactions }, admin.id);
  audit(admin, "user.delete", { target: result.email, deleted: result.deleted });
  return json(result);
});
