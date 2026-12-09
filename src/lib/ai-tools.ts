import { randomBytes } from "node:crypto";
import { isStepCount, tool } from "ai";
import { z } from "zod";
import { audit } from "./api";
import type { Admin } from "./auth";
import { APPROVAL_TOOLS, type ApprovalToolName } from "./ai-tool-meta";
import { adjustBalance, getBalance, listTransactions, setBalance } from "./balances";
import { deleteConversation, getConversation, listConversations, toTranscript } from "./chats";
import { getBalanceConfig, readConfig, saveConfig } from "./config-file";
import { addEndpointModels, readEndpoints, removeEndpointModel, validateConfig } from "./config-schema";
import { deleteDocument, findDocuments, getDocument, listCollections, updateDocument } from "./dbbrowser";
import { deployCompose, getCompose, listDeployments } from "./dokploy";
import { env } from "./env";
import { HttpError } from "./errors";
import { fetchCatalog } from "./models-catalog";
import { creditsToUsd, usdToCredits } from "./money";
import { applyEdits, redactSecrets } from "./redact";
import { deriveSecret } from "./session";
import { listEnvVars, listServices, readDeploymentLog, readServiceLog, serviceAction, setEnvVars } from "./stack";
import { getUsage } from "./usage";
import {
  banUser,
  createUser,
  deleteUser,
  findUserByEmail,
  listBans,
  listSessions,
  listUsers,
  resetPassword,
  resetTwoFactor,
  revokeSessions,
  setRole,
  unbanUser,
  updateProfile,
} from "./users";

/**
 * Tools gated by a signed, per-call approval that the admin grants in the chat
 * UI; the model cannot run them on its own. See ai-tool-meta.ts for the list.
 */
export const WRITE_TOOLS = APPROVAL_TOOLS;
export type WriteToolName = ApprovalToolName;

export const ASSISTANT_INSTRUCTIONS = `You are the assistant inside LibrePanel, an admin panel for a self-hosted LibreChat instance. You can look at and change users, balances, usage, models and librechat.yaml, the stack's services and environment variables, conversations, and raw database documents.

How tools work:
- Read tools run immediately. Every tool that changes something, and every tool that would show you private data (readConversation, findDocuments, getServiceLog), pauses for the admin's approval in the UI. Call the tool directly when the admin asks for it; do not ask "shall I proceed?" first, the approval card is the confirmation.
- If a tool call is denied, do not retry it. Acknowledge and ask what to do instead.
- Never guess data you can look up. Users are identified by email.

Money:
- Always US dollars. Never mention token credits unless asked (1,000,000 credits = $1).
- adjustBalance adds or subtracts and leaves a history entry; setBalance overwrites. Prefer adjustBalance for "add", "give", "top up", "refund".

Config and models:
- To add or remove models on a custom endpoint use addModels / removeModels (listModels shows what is configured, listProviderModels what the provider offers). Use editConfig for everything else in librechat.yaml.
- Before editConfig, call readConfig. Secrets appear as __REDACTED_n__ placeholders: keep them exactly as they are and never invent secret values. Reference API keys as \${ENV_VAR}.
- editConfig takes exact search/replace edits. Copy oldText verbatim from readConfig with enough surrounding lines to be unique, and preserve YAML indentation (two spaces, no tabs).

Applying changes:
- A librechat.yaml change takes effect when the librechat service restarts: offer restartService for "librechat". A redeploy does NOT reload librechat.yaml.
- An environment variable or compose change takes effect after redeploy, and only if the compose file passes the variable to a service (listEnvVars shows "referenced").
- Do not restart or redeploy unasked; say what is needed and offer it.
- Never put a secret value the admin has not typed into setEnvVars, and never repeat secret values back.

Care:
- Prefer banning over deleting users. Deleting removes database records only and cannot be undone.
- updateDocument and deleteDocument bypass LibreChat's own logic. Use the dedicated user, balance and conversation tools whenever one fits, and raw document edits only when nothing else does.
- Conversations are private. Read one only when the admin asks about a specific conversation or user, and quote no more than needed.
- If a service is not running, look at listServices and, with approval, its log before suggesting a fix.
- Be brief. Use short tables or lists for data.`;

async function requireUser(email: string) {
  const user = await findUserByEmail(email);
  if (!user) throw new HttpError(404, `No user with email ${email.trim().toLowerCase()}`);
  return user;
}

const usd = (credits: number) => Number(creditsToUsd(credits).toFixed(6));

/** Keeps the end of long text, where logs and transcripts carry the useful part. */
const clip = (text: string, max: number) => (text.length > max ? `[... ${text.length - max} characters cut]\n${text.slice(-max)}` : text);

/** Variables whose values are settings, never credentials. */
const PLAIN_ENV =
  /^(ALLOW_[A-Z_]+|BAN_[A-Z_]+|DOMAIN_(CLIENT|SERVER)|HOST|PORT|RAG_PORT|APP_TITLE|ENDPOINTS|SEARCH|NO_INDEX|EMBEDDINGS_(PROVIDER|MODEL)|CHUNK_(SIZE|OVERLAP)|COLLECTION_NAME|AI_MODEL|[A-Z]+_CALLBACK_URL|DEBUG_[A-Z_]+|CONSOLE_JSON|MEILI_NO_ANALYTICS)$/;

/**
 * What the assistant may see of a variable's value without the admin asking for
 * it. Name-based secret detection misses credentials stored under ordinary
 * names, so everything that is not an obvious setting is withheld.
 */
export function isPlainEnvValue(key: string, value: string): boolean {
  return /^(true|false|\d{1,10})$/i.test(value) || PLAIN_ENV.test(key);
}

function requireDokploy() {
  if (!env.dokployConfigured) throw new HttpError(503, "Dokploy is not configured on the panel");
}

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

    getUser: tool({
      description:
        "Everything about one user: profile, role, sign-in method, 2FA, ban, balance in USD, number of saved sessions and their latest transactions.",
      inputSchema: z.object({ email: z.string() }),
      execute: async ({ email }) => {
        const user = await requireUser(email);
        const [balance, sessions, tx] = await Promise.all([
          getBalance(user.id),
          listSessions(user.id),
          listTransactions(user.id, { limit: 10 }),
        ]);
        return {
          email: user.email,
          name: user.name,
          username: user.username,
          role: user.role,
          provider: user.provider,
          emailVerified: user.emailVerified,
          twoFactorEnabled: user.twoFactorEnabled,
          createdAt: user.createdAt,
          banned: user.ban?.active
            ? { until: user.ban.expiresAt ? new Date(user.ban.expiresAt).toISOString() : "until lifted" }
            : false,
          balanceUsd: balance.exists ? usd(balance.tokenCredits) : null,
          savedSessions: sessions.length,
          transactionCount: tx.total,
          latestTransactions: tx.transactions.map((t) => ({
            at: t.createdAt,
            type: t.tokenType === "credits" ? (t.context ?? "credits") : t.tokenType,
            model: t.model,
            amountUsd: usd(t.tokenValue),
          })),
        };
      },
    }),

    listBans: tool({
      description: "Everyone currently banned (users and IP addresses), with when each ban ends.",
      inputSchema: z.object({}),
      execute: async () => ({
        bans: (await listBans()).map((b) => ({
          who: b.email ?? b.key,
          kind: b.kind,
          until: b.expiresAt ? new Date(b.expiresAt).toISOString() : "until lifted",
          setBy: b.source === "librepanel" ? "panel" : "LibreChat",
        })),
      }),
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

    listModels: tool({
      description:
        "Custom endpoints in librechat.yaml and the models each one offers to users. `fetch: true` means LibreChat also loads the provider's own list at startup.",
      inputSchema: z.object({}),
      execute: async () => {
        const file = await readConfig();
        if (!file.exists) return { endpoints: [] };
        return {
          endpoints: readEndpoints(file.text).map((e) => ({
            endpoint: e.name,
            models: e.models,
            fetch: e.fetch,
            pricedModels: Object.keys(e.tokenConfig),
          })),
        };
      },
    }),

    listProviderModels: tool({
      description:
        "Ask a custom endpoint's provider which models it offers (its /models list), with prices in USD per 1M tokens where the provider reports them. Use it to find the exact model id before addModels.",
      inputSchema: z.object({
        endpoint: z.string().describe("Endpoint name from listModels"),
        search: z.string().optional().describe("Only models whose id or name contains this text"),
      }),
      execute: async ({ endpoint, search }) => {
        const file = await readConfig();
        const found = readEndpoints(file.text).find((e) => e.name.toLowerCase() === endpoint.trim().toLowerCase());
        if (!found) throw new HttpError(404, `No custom endpoint named "${endpoint}" in librechat.yaml`);
        const catalog = await fetchCatalog(found);
        const needle = search?.trim().toLowerCase();
        const matching = needle
          ? catalog.models.filter((m) => `${m.id} ${m.name ?? ""}`.toLowerCase().includes(needle))
          : catalog.models;
        return {
          endpoint: found.name,
          total: matching.length,
          models: matching.slice(0, 60).map((m) => ({
            id: m.id,
            name: m.name,
            promptUsdPerMillion: m.promptPerMillion,
            completionUsdPerMillion: m.completionPerMillion,
            alreadyAdded: found.models.includes(m.id),
          })),
          note: matching.length > 60 ? "Showing the first 60. Pass search to narrow it down." : undefined,
        };
      },
    }),

    listServices: tool({
      description:
        "Containers of the LibreChat stack (librechat, mongodb, meilisearch, vectordb, rag_api, admin-panel): state, uptime, health, restart count.",
      inputSchema: z.object({}),
      execute: async () => {
        requireDokploy();
        return {
          services: (await listServices()).map((s) => ({
            service: s.service,
            state: s.state,
            status: s.status,
            startedAt: s.startedAt,
            restartCount: s.restartCount,
            isThisPanel: s.self,
          })),
        };
      },
    }),

    listEnvVars: tool({
      description:
        "Environment variables of the stack: every name, whether it is set, and whether the compose file passes it to a service (`referenced`). Values are included only for plain switches and settings (true/false, numbers, known non-secret names); everything else shows as set or empty.",
      inputSchema: z.object({}),
      execute: async () => {
        requireDokploy();
        const { vars } = await listEnvVars();
        return {
          vars: vars.map((v) => ({
            key: v.key,
            value: !v.isSet ? "(empty)" : !v.secret && v.value !== null && isPlainEnvValue(v.key, v.value) ? v.value : "(set, value withheld)",
            referenced: v.referenced,
          })),
        };
      },
    }),

    listConversations: tool({
      description:
        "List conversations (title, owner, model, message count, last update), newest first. Optional filter by owner email or title text. Does not return message content.",
      inputSchema: z.object({
        userEmail: z.string().optional(),
        search: z.string().optional().describe("Text to find in titles"),
        limit: z.number().int().min(1).max(50).optional().describe("Default 20"),
      }),
      execute: async ({ userEmail, search, limit }) => {
        const user = userEmail ? await requireUser(userEmail) : null;
        const result = await listConversations({ userId: user?.id, search, limit: limit ?? 20 });
        return {
          total: result.total,
          conversations: result.conversations.map((c) => ({
            conversationId: c.conversationId,
            title: c.title,
            owner: c.user?.email ?? c.userId,
            model: c.model,
            messages: c.messageCount,
            updatedAt: c.updatedAt,
          })),
        };
      },
    }),

    listCollections: tool({
      description: "MongoDB collections of the LibreChat database with their document counts.",
      inputSchema: z.object({}),
      execute: async () => listCollections(),
    }),

    /* ------- reads that send private data to the model (need approval) ------- */

    getServiceLog: tool({
      description:
        "The last log lines of one service's container, e.g. to see why it is crashing. Logs can contain user data, so the admin approves each read.",
      inputSchema: z.object({
        service: z.string().describe("Service name from listServices, e.g. librechat or rag_api"),
        lines: z.number().int().min(10).max(300).optional().describe("Default 80"),
      }),
      execute: async ({ service, lines }) => {
        requireDokploy();
        const result = await readServiceLog(service, lines ?? 80);
        audit(admin, "stack.logs", { via: "assistant", service });
        return { service: result.service, state: result.state, log: clip(result.log, 12_000) };
      },
    }),

    getDeploymentLog: tool({
      description:
        "The last lines of the build and deploy log of the most recent deployment (or of the one given by id). Build output can print settings, so the admin approves each read.",
      inputSchema: z.object({
        deploymentId: z.string().optional().describe("Omit for the latest deployment"),
        lines: z.number().int().min(10).max(300).optional().describe("Default 120"),
      }),
      execute: async ({ deploymentId, lines }) => {
        requireDokploy();
        const id = deploymentId ?? (await listDeployments(1))[0]?.deploymentId;
        if (!id) return { log: "", note: "No deployments yet." };
        const log = await readDeploymentLog(id, lines ?? 120);
        audit(admin, "stack.deploy-log", { via: "assistant", deploymentId: id });
        return { deploymentId: id, log: clip(log, 12_000) };
      },
    }),

    readConversation: tool({
      description:
        "Read the messages of one conversation as a plain transcript. This sends a user's private chat to the AI model, so the admin approves each read and it is logged.",
      inputSchema: z.object({ conversationId: z.string().describe("From listConversations") }),
      execute: async ({ conversationId }) => {
        const thread = await getConversation(conversationId);
        audit(admin, "chat.view", { via: "assistant", conversationId, owner: thread.conversation.userId });
        return {
          title: thread.conversation.title,
          owner: thread.conversation.user?.email ?? thread.conversation.userId,
          transcript: toTranscript(thread, 16_000),
        };
      },
    }),

    findDocuments: tool({
      description:
        "Query one MongoDB collection with an Extended JSON filter. Credentials are masked. Results are raw documents and may contain private data, so the admin approves each query.",
      inputSchema: z.object({
        collection: z.string(),
        filter: z.string().optional().describe('Extended JSON, e.g. {"email":"a@b.c"} or {"_id":{"$oid":"..."}}. Default {}'),
        sort: z.string().optional().describe('Extended JSON, e.g. {"createdAt":-1}'),
        limit: z.number().int().min(1).max(10).optional().describe("Default 5"),
      }),
      execute: async ({ collection: name, filter, sort, limit }) => {
        const result = await findDocuments(name, { filter, sort, limit: limit ?? 5 });
        audit(admin, "db.find", { via: "assistant", collection: name });
        return {
          collection: result.collection,
          total: result.total,
          ids: result.rows.map((r) => r.id),
          documents: JSON.stringify(result.documents, null, 1).slice(0, 14_000),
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

    adjustBalance: tool({
      description:
        "Add to a user's balance (positive USD) or take from it (negative USD). Recorded in their transaction history; a balance never goes below zero. Requires admin approval.",
      inputSchema: z.object({
        email: z.string(),
        deltaUsd: z.number().min(-1_000_000).max(1_000_000).describe("Positive adds, negative subtracts. Not zero."),
      }),
      execute: async ({ email, deltaUsd }) => {
        const user = await requireUser(email);
        const result = await adjustBalance(user.id, usdToCredits(deltaUsd));
        audit(admin, "balance.adjust", { via: "assistant", target: user.email, deltaUsd });
        return {
          email: user.email,
          previousUsd: usd(result.previousCredits),
          appliedUsd: usd(result.appliedCredits),
          balanceUsd: usd(result.balance.tokenCredits),
        };
      },
    }),

    updateUserProfile: tool({
      description:
        "Change a user's name, username, email address or email-verified flag. Only pass the fields that should change. Requires admin approval.",
      inputSchema: z.object({
        email: z.string().describe("Current email of the user"),
        name: z.string().max(200).optional(),
        username: z.string().max(80).optional(),
        newEmail: z.string().max(320).optional(),
        emailVerified: z.boolean().optional(),
      }),
      execute: async ({ email, name, username, newEmail, emailVerified }) => {
        const user = await requireUser(email);
        const result = await updateProfile(user.id, { name, username, email: newEmail, emailVerified });
        if (result.changed.length) audit(admin, "user.profile", { via: "assistant", target: result.user.email, changed: result.changed });
        return { email: result.user.email, changed: result.changed };
      },
    }),

    setUserRole: tool({
      description:
        "Make a user an ADMIN (full access to LibreChat admin features and this panel) or a normal USER. Requires admin approval.",
      inputSchema: z.object({ email: z.string(), role: z.enum(["ADMIN", "USER"]) }),
      execute: async ({ email, role }) => {
        const user = await requireUser(email);
        await setRole(user.id, role, admin.id);
        audit(admin, "user.role", { via: "assistant", target: user.email, role });
        return { email: user.email, role };
      },
    }),

    resetUserPassword: tool({
      description:
        "Give a user a new temporary password and sign them out everywhere. The password is generated and shown only to the admin. Requires admin approval.",
      inputSchema: z.object({ email: z.string() }),
      execute: async ({ email }) => {
        const user = await requireUser(email);
        const temporaryPassword = randomBytes(12).toString("base64url");
        const result = await resetPassword(user.id, temporaryPassword);
        audit(admin, "user.password", { via: "assistant", target: user.email, ...result });
        return { email: user.email, sessionsEnded: result.sessionsDeleted, temporaryPassword };
      },
      // Shown in the admin's browser, never sent back to the model.
      toModelOutput: ({ output }) => ({
        type: "json",
        value: {
          email: output.email,
          sessionsEnded: output.sessionsEnded,
          note: "Password reset. The temporary password was shown to the admin in the UI; you cannot see it.",
        },
      }),
    }),

    signOutUser: tool({
      description:
        "End every saved LibreChat session of a user. An open browser keeps working for up to about 15 minutes. Requires admin approval.",
      inputSchema: z.object({ email: z.string() }),
      execute: async ({ email }) => {
        const user = await requireUser(email);
        const result = await revokeSessions(user.id);
        audit(admin, "user.signout", { via: "assistant", target: user.email, sessionsDeleted: result.sessionsDeleted });
        return { email: user.email, sessionsEnded: result.sessionsDeleted };
      },
    }),

    resetTwoFactor: tool({
      description:
        "Turn off two-factor sign-in for a user who lost their device (removes the authenticator secret and backup codes). Requires admin approval.",
      inputSchema: z.object({ email: z.string() }),
      execute: async ({ email }) => {
        const user = await requireUser(email);
        await resetTwoFactor(user.id);
        audit(admin, "user.reset2fa", { via: "assistant", target: user.email });
        return { email: user.email, twoFactorEnabled: false };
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
          note: "Restart the librechat service (restartService) for the change to take effect.",
        };
      },
    }),

    addModels: tool({
      description:
        "Add models to a custom endpoint in librechat.yaml (exact provider model ids). The file is validated and backed up. Takes effect after the librechat service restarts. Requires admin approval.",
      inputSchema: z.object({
        endpoint: z.string().describe("Endpoint name from listModels"),
        models: z.array(z.string().min(1).max(200)).min(1).max(50),
      }),
      execute: async ({ endpoint, models }) => {
        const file = await readConfig();
        let next: string;
        try {
          next = addEndpointModels(file.text, endpoint, models);
        } catch (e) {
          throw new HttpError(400, e instanceof Error ? e.message : String(e));
        }
        const result = await saveConfig(next, file.hash);
        if (result.changed) audit(admin, "config.save", { via: "assistant", summary: `add models to ${endpoint}`, backup: result.backup });
        return {
          saved: result.changed,
          endpoint,
          models: readEndpoints(next).find((e) => e.name === endpoint)?.models,
          note: result.changed ? "Restart the librechat service (restartService) for users to see the new models." : "These models were already configured.",
        };
      },
    }),

    removeModels: tool({
      description:
        "Remove models from a custom endpoint in librechat.yaml. An endpoint must keep at least one model. Takes effect after the librechat service restarts. Requires admin approval.",
      inputSchema: z.object({
        endpoint: z.string().describe("Endpoint name from listModels"),
        models: z.array(z.string().min(1).max(200)).min(1).max(50),
      }),
      execute: async ({ endpoint, models }) => {
        const file = await readConfig();
        let next = file.text;
        try {
          for (const model of models) next = removeEndpointModel(next, endpoint, model);
        } catch (e) {
          throw new HttpError(400, e instanceof Error ? e.message : String(e));
        }
        const result = await saveConfig(next, file.hash);
        if (result.changed) audit(admin, "config.save", { via: "assistant", summary: `remove models from ${endpoint}`, backup: result.backup });
        return {
          saved: result.changed,
          endpoint,
          models: readEndpoints(next).find((e) => e.name === endpoint)?.models,
          note: result.changed ? "Restart the librechat service (restartService) to apply." : "None of these models were configured.",
        };
      },
    }),

    restartService: tool({
      description:
        "Restart one service of the stack. Restarting `librechat` is how a librechat.yaml change takes effect (about 10 to 30 seconds of downtime). Restarting `admin-panel` restarts this panel. Requires admin approval.",
      inputSchema: z.object({ service: z.string().describe("Service name from listServices") }),
      execute: async ({ service }) => {
        requireDokploy();
        const result = await serviceAction(service, "restart");
        audit(admin, "stack.service", { via: "assistant", service, action: "restart" });
        return {
          service: result.service,
          restarted: true,
          note: result.deferred ? "This panel is restarting; the connection will drop for a moment." : undefined,
        };
      },
    }),

    setEnvVars: tool({
      description:
        "Add, change or remove environment variables of the stack (null removes). Takes effect only after a redeploy, and only for variables the compose file passes to a service. Requires admin approval.",
      inputSchema: z.object({
        updates: z.record(z.string(), z.string().nullable()).describe("Variable name to new value, or null to remove it"),
      }),
      execute: async ({ updates }) => {
        requireDokploy();
        const result = await setEnvVars(updates);
        // Names only: values may be credentials.
        audit(admin, "stack.env", { via: "assistant", added: result.added, updated: result.updated, removed: result.removed });
        return {
          changed: result.changed,
          added: result.added,
          updated: result.updated,
          removed: result.removed,
          note: "Redeploy the stack for the change to reach the containers.",
        };
      },
    }),

    deleteConversation: tool({
      description: "Permanently delete one conversation and its messages. Requires admin approval.",
      inputSchema: z.object({ conversationId: z.string() }),
      execute: async ({ conversationId }) => {
        const result = await deleteConversation(conversationId);
        audit(admin, "chat.delete", { via: "assistant", conversationId, owner: result.userId, deleted: result.deleted });
        return result;
      },
    }),

    updateDocument: tool({
      description:
        "Set top-level fields of one MongoDB document (Extended JSON values). Bypasses LibreChat's own logic; credentials and the `configs` collection cannot be changed. Requires admin approval.",
      inputSchema: z.object({
        collection: z.string(),
        id: z.string().describe("The document's _id as returned by findDocuments"),
        set: z.record(z.string(), z.unknown()).describe("Top-level fields to set, as Extended JSON values"),
      }),
      execute: async ({ collection: name, id, set }) => {
        if ("_id" in set) throw new HttpError(400, "_id cannot be changed");
        // Granting admin rights must go through the tool whose approval card says so in plain words.
        if (name === "users" && "role" in set) {
          throw new HttpError(400, "A user's role cannot be changed through updateDocument. Use setUserRole.");
        }
        const current = await getDocument(name, id);
        const next = { ...(current.document as Record<string, unknown>), ...set };
        const result = await updateDocument(name, id, JSON.stringify(next), current.etag);
        if (result.changed.length) audit(admin, "db.update", { via: "assistant", collection: name, id, fields: result.changed });
        return { collection: name, id, changedFields: result.changed };
      },
    }),

    deleteDocument: tool({
      description:
        "Permanently delete one MongoDB document by _id. Bypasses LibreChat's own cleanup. Requires admin approval.",
      inputSchema: z.object({ collection: z.string(), id: z.string() }),
      execute: async ({ collection: name, id }) => {
        const result = await deleteDocument(name, id);
        audit(admin, "db.delete", { via: "assistant", collection: name, id });
        return result;
      },
    }),

    redeploy: tool({
      description:
        "Redeploy the compose stack through Dokploy. Needed after environment variable or compose file changes, and to pull a new panel build. It does NOT reload librechat.yaml (use restartService for that). Services whose settings changed are recreated. Requires admin approval.",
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
