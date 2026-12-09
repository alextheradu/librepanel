import { randomBytes } from "node:crypto";
import { isStepCount, tool } from "ai";
import { z } from "zod";
import { audit } from "./api";
import type { Admin } from "./auth";
import { getBalance, setBalance } from "./balances";
import { getBalanceConfig, readConfig, saveConfig } from "./config-file";
import { validateConfig } from "./config-schema";
import { deployCompose, getCompose, listDeployments } from "./dokploy";
import { env } from "./env";
import { HttpError } from "./errors";
import { creditsToUsd, usdToCredits } from "./money";
import { applyEdits, redactSecrets } from "./redact";
import { deriveSecret } from "./session";
import { getUsage } from "./usage";
import { banUser, createUser, deleteUser, findUserByEmail, listUsers, unbanUser } from "./users";

/**
 * Tools that change something. Each one is gated by a signed, per-call approval
 * that the admin grants in the chat UI; the model cannot run them on its own.
 */
export const WRITE_TOOLS = [
  "setBalance",
  "createUser",
  "banUser",
  "unbanUser",
  "deleteUser",
  "editConfig",
  "redeploy",
] as const;

export type WriteToolName = (typeof WRITE_TOOLS)[number];

export const ASSISTANT_INSTRUCTIONS = `You are the assistant inside LibrePanel, an admin panel for a self-hosted LibreChat instance. You help the admin inspect users, usage, balances and librechat.yaml, and you can propose changes.

Rules:
- Money is always US dollars. Never mention token credits unless asked (1,000,000 credits = $1).
- Read tools run immediately. Write tools (setBalance, createUser, banUser, unbanUser, deleteUser, editConfig, redeploy) pause for the admin's approval in the UI. Call them directly when the admin asks for a change; do not ask "shall I proceed?" first, the approval card is the confirmation.
- If a tool call is denied, do not retry it. Acknowledge and ask what to do instead.
- Before editConfig, call readConfig. Secrets appear as __REDACTED_n__ placeholders: keep them exactly as they are and never invent secret values. Reference API keys as \${ENV_VAR}.
- editConfig takes exact search/replace edits. Copy oldText verbatim from readConfig with enough surrounding lines to be unique, and preserve YAML indentation (two spaces, no tabs).
- librechat.yaml and environment changes only take effect after a redeploy. Say so, and offer redeploy rather than triggering it unasked.
- Prefer banning over deleting users. Deleting removes database records only and cannot be undone.
- Be brief. Use short tables or lists for data. Never guess data you can look up.`;

async function requireUser(email: string) {
  const user = await findUserByEmail(email);
  if (!user) throw new HttpError(404, `No user with email ${email.trim().toLowerCase()}`);
  return user;
}

const usd = (credits: number) => Number(creditsToUsd(credits).toFixed(6));

export function buildTools(admin: Admin) {
  return {
    /* ------------------------------ read -------------------------------- */

    listUsers: tool({
      description: "List LibreChat users, newest first. Optional search on email, name or username.",
      inputSchema: z.object({
        search: z.string().optional().describe("Substring to match against email, name or username"),
        limit: z.number().int().min(1).max(100).optional().describe("Default 25"),
      }),
      execute: async ({ search, limit }) => {
        const result = await listUsers({ search, limit: limit ?? 25 });
        return {
          total: result.total,
          users: result.users.map((u) => ({
            email: u.email,
            name: u.name,
            username: u.username,
            role: u.role,
            provider: u.provider,
            createdAt: u.createdAt,
            balanceUsd: u.tokenCredits === null ? null : usd(u.tokenCredits),
            banned: Boolean(u.ban?.active),
          })),
        };
      },
    }),

    getUsage: tool({
      description:
        "Spend and token usage for the last N days (UTC), in USD: totals, per user, per model, per day. Pass userEmail to scope to one user.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(366).optional().describe("Default 30"),
        userEmail: z.string().optional(),
      }),
      execute: async ({ days, userEmail }) => {
        const user = userEmail ? await requireUser(userEmail) : null;
        const report = await getUsage({ days: days ?? 30, userId: user?.id });
        const row = (r: { spendCredits: number; promptTokens: number; completionTokens: number; transactions: number }) => ({
          spendUsd: usd(r.spendCredits),
          promptTokens: r.promptTokens,
          completionTokens: r.completionTokens,
          transactions: r.transactions,
        });
        return {
          from: report.from.slice(0, 10),
          to: report.byDay.at(-1)?.day,
          scope: user ? user.email : "all users",
          totals: { ...row(report.totals), creditsAddedUsd: usd(report.totals.creditsAdded) },
          byUser: report.byUser.slice(0, 15).map((u) => ({ email: u.email ?? u.userId, ...row(u) })),
          byModel: report.byModel.slice(0, 15).map((m) => ({ model: m.model, ...row(m) })),
          byDay: report.byDay.filter((d) => d.transactions > 0).map((d) => ({ day: d.day, spendUsd: usd(d.spendCredits) })),
        };
      },
    }),

    getBalance: tool({
      description: "Current balance of one user in USD, plus whether balances are enabled in librechat.yaml.",
      inputSchema: z.object({ email: z.string() }),
      execute: async ({ email }) => {
        const user = await requireUser(email);
        const [balance, config] = await Promise.all([getBalance(user.id), getBalanceConfig().catch(() => null)]);
        return {
          email: user.email,
          hasBalanceRecord: balance.exists,
          balanceUsd: usd(balance.tokenCredits),
          autoRefillEnabled: balance.autoRefillEnabled,
          balanceEnabledInConfig: config?.enabled ?? null,
        };
      },
    }),

    readConfig: tool({
      description:
        "Read librechat.yaml. Literal secrets are replaced with __REDACTED_n__ placeholders. Also returns validation issues.",
      inputSchema: z.object({}),
      execute: async () => {
        const file = await readConfig();
        if (!file.exists) return { exists: false as const, yaml: "", issues: [] };
        return {
          exists: true as const,
          yaml: redactSecrets(file.text).text,
          issues: validateConfig(file.text).issues,
        };
      },
    }),

    getDeployStatus: tool({
      description: "Status of the Dokploy compose stack and its most recent deployments.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!env.dokployConfigured) return { configured: false as const };
        const [compose, deployments] = await Promise.all([getCompose(), listDeployments(5)]);
        return {
          configured: true as const,
          name: compose.name,
          status: compose.composeStatus,
          recent: deployments.map((d) => ({ title: d.title, status: d.status, createdAt: d.createdAt })),
        };
      },
    }),

    /* ------------------------ write (need approval) --------------------- */

    setBalance: tool({
      description: "Set a user's balance to an exact USD amount (overwrites, does not add). Requires admin approval.",
      inputSchema: z.object({
        email: z.string(),
        usd: z.number().min(0).max(1_000_000).describe("New balance in US dollars"),
      }),
      execute: async ({ email, usd: amount }) => {
        const user = await requireUser(email);
        const before = await getBalance(user.id);
        const after = await setBalance(user.id, usdToCredits(amount));
        audit(admin, "balance.set", { via: "assistant", target: user.email, usd: amount });
        return { email: user.email, previousUsd: usd(before.tokenCredits), balanceUsd: usd(after.tokenCredits) };
      },
    }),

    createUser: tool({
      description:
        "Create a local LibreChat user (role USER, email verified). A temporary password is generated and shown only to the admin. Requires admin approval.",
      inputSchema: z.object({
        email: z.string(),
        name: z.string().optional(),
        username: z.string().optional(),
      }),
      execute: async (input) => {
        const temporaryPassword = randomBytes(12).toString("base64url");
        const created = await createUser({ ...input, password: temporaryPassword });
        audit(admin, "user.create", { via: "assistant", target: created.email });
        return {
          email: created.email,
          name: created.name,
          balanceCreated: created.balanceCreated,
          startBalanceUsd: created.startBalance === null ? null : usd(created.startBalance),
          temporaryPassword,
        };
      },
      // The password is rendered in the admin's browser but never sent back to the model.
      toModelOutput: ({ output }) => ({
        type: "json",
        value: {
          email: output.email,
          name: output.name,
          balanceCreated: output.balanceCreated,
          startBalanceUsd: output.startBalanceUsd,
          note: "User created. The temporary password was shown to the admin in the UI; you cannot see it.",
        },
      }),
    }),

    banUser: tool({
      description:
        "Ban a user and end their sessions. Omit hours for a ban that lasts until lifted. Needs BAN_VIOLATIONS=true on LibreChat. Requires admin approval.",
      inputSchema: z.object({
        email: z.string(),
        hours: z.number().positive().max(87600).optional().describe("Ban length in hours; omit for no expiry"),
      }),
      execute: async ({ email, hours }) => {
        const user = await requireUser(email);
        const result = await banUser(user.id, hours ? hours * 3_600_000 : null, admin.id);
        audit(admin, "user.ban", { via: "assistant", target: user.email, expiresAt: result.expiresAt });
        return {
          email: user.email,
          bannedUntil: result.expiresAt ? new Date(result.expiresAt).toISOString() : "until lifted",
          sessionsEnded: result.sessionsDeleted,
        };
      },
    }),

    unbanUser: tool({
      description: "Lift a ban from a user. Requires admin approval.",
      inputSchema: z.object({ email: z.string() }),
      execute: async ({ email }) => {
        const user = await requireUser(email);
        const result = await unbanUser(user.id);
        audit(admin, "user.unban", { via: "assistant", target: user.email });
        return { email: user.email, wasBanned: result.removed > 0 };
      },
    }),

    deleteUser: tool({
      description:
        "Permanently delete a user and their conversations, messages and other database records. Irreversible; uploaded file blobs are not removed. Prefer banUser. Requires admin approval.",
      inputSchema: z.object({
        email: z.string(),
        deleteTransactions: z.boolean().optional().describe("Also delete usage history. Default false."),
      }),
      execute: async ({ email, deleteTransactions }) => {
        const user = await requireUser(email);
        const result = await deleteUser(user.id, { deleteTransactions: deleteTransactions ?? false }, admin.id);
        audit(admin, "user.delete", { via: "assistant", target: result.email, deleted: result.deleted });
        return result;
      },
    }),

    editConfig: tool({
      description:
        "Propose an edit to librechat.yaml as exact search/replace pairs. The admin reviews a diff and approves; the file is then validated, backed up and saved. An empty oldText appends newText to the end of the file.",
      inputSchema: z.object({
        summary: z.string().describe("One sentence describing the change for the admin"),
        edits: z
          .array(
            z.object({
              oldText: z.string().describe("Exact text currently in the file (copied from readConfig); must match once"),
              newText: z.string().describe("Replacement text"),
            }),
          )
          .min(1)
          .max(20),
      }),
      execute: async ({ summary, edits }) => {
        const file = await readConfig();
        let next: string;
        try {
          next = applyEdits(file.text, edits);
        } catch (e) {
          throw new HttpError(409, e instanceof Error ? e.message : String(e));
        }
        const result = await saveConfig(next, file.hash);
        if (result.changed) audit(admin, "config.save", { via: "assistant", summary, backup: result.backup });
        return {
          saved: result.changed,
          backup: result.backup,
          warnings: result.issues.filter((i) => i.level === "warning").map((i) => i.message),
          note: "LibreChat must be redeployed to pick up the change.",
        };
      },
    }),

    redeploy: tool({
      description:
        "Redeploy the LibreChat compose stack through Dokploy so config and env changes take effect. Causes a short outage and restarts this panel too. Requires admin approval.",
      inputSchema: z.object({ reason: z.string().describe("Short reason, used as the deployment title") }),
      execute: async ({ reason }) => {
        if (!env.dokployConfigured) throw new HttpError(503, "Dokploy is not configured on the panel");
        await deployCompose(`LibrePanel: ${reason.slice(0, 120)}`, `Triggered by ${admin.email} via assistant`);
        audit(admin, "deploy", { via: "assistant", reason });
        return { queued: true, note: "Deployment queued. The panel may drop the connection while it restarts." };
      },
    }),
  };
}

export type PanelTools = ReturnType<typeof buildTools>;

/**
 * Everything about an assistant call except the model and the messages. Kept in
 * one place so the route and the tests exercise the same approval policy.
 */
export function assistantOptions(admin: Admin) {
  return {
    instructions: ASSISTANT_INSTRUCTIONS,
    tools: buildTools(admin),
    // Every write waits for the admin's explicit approval in the UI.
    toolApproval: Object.fromEntries(WRITE_TOOLS.map((name) => [name, "user-approval"])) as Record<
      WriteToolName,
      "user-approval"
    >,
    // Signs each approval request, so an edited message history cannot present a
    // different tool input (or a call that was never shown) as approved.
    experimental_toolApprovalSecret: deriveSecret(env.sessionSecret, "tool-approval"),
    stopWhen: isStepCount(10),
  };
}
