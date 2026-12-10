import { z } from "zod";
import { SIGN_IN_PROVIDER_IDS } from "@/lib/providers";
import { adminRoute, audit, json, readBody } from "@/lib/api";
import { HttpError } from "@/lib/errors";
import {
  banUser,
  deleteUser,
  getUser,
  resetPassword,
  resetTwoFactor,
  revokeSessions,
  setRole,
  unbanUser,
  updateProfile,
} from "@/lib/users";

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
  z.object({
    action: z.literal("profile"),
    name: z.string().max(200).optional(),
    username: z.string().max(80).optional(),
    email: z.string().min(3).max(320).optional(),
    emailVerified: z.boolean().optional(),
    provider: z.enum(SIGN_IN_PROVIDER_IDS).optional(),
  }),
  z.object({ action: z.literal("signout") }),
  z.object({ action: z.literal("reset2fa") }),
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
    case "profile": {
      const result = await updateProfile(id, {
        name: body.name,
        username: body.username,
        email: body.email,
        emailVerified: body.emailVerified,
        provider: body.provider,
      });
      if (result.changed.length) audit(admin, "user.profile", { target: result.user.email, changed: result.changed });
      return json(result);
    }
    case "signout": {
      const result = await revokeSessions(id);
      audit(admin, "user.signout", { target: result.email, sessionsDeleted: result.sessionsDeleted });
      return json(result);
    }
    case "reset2fa": {
      const result = await resetTwoFactor(id);
      audit(admin, "user.reset2fa", { target: result.email });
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
