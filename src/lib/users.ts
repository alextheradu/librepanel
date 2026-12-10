import bcrypt from "bcryptjs";
import type { Document, Filter } from "mongodb";
import { getBalanceConfig } from "./config-file";
import { HttpError } from "./errors";
import { collection, db, toObjectId, type ObjectId } from "./mongo";
import { SIGN_IN_PROVIDER_IDS } from "./providers";

export const BCRYPT_ROUNDS = 10;
export type Role = "ADMIN" | "USER";

export type BanInfo = { active: boolean; expiresAt: number | null };

export type PanelUser = {
  id: string;
  name: string;
  username: string;
  email: string;
  emailVerified: boolean;
  provider: string;
  role: string;
  twoFactorEnabled: boolean;
  createdAt: string | null;
  tokenCredits: number | null;
  ban: BanInfo | null;
};

/** Never project password hashes, TOTP secrets, backup codes, or refresh tokens. */
const SAFE_PROJECTION = {
  name: 1,
  username: 1,
  email: 1,
  emailVerified: 1,
  provider: 1,
  role: 1,
  twoFactorEnabled: 1,
  createdAt: 1,
} as const;

const EMAIL_RE = /^\S+@\S+\.\S+$/;

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validatePassword(password: string) {
  if (password.length < 8) throw new HttpError(400, "Password must be at least 8 characters");
  if (password.length > 128) throw new HttpError(400, "Password must be at most 128 characters");
}

/* ------------------------------- bans ---------------------------------- */

/**
 * LibreChat stores bans through Keyv in the `logs` collection:
 *   { key: "BANS:<userId>", value: JSON.stringify({ value: {...}, expires }), expiresAt: Date|null }
 * checkBan reads "BANS:<userId>" on every request (only when BAN_VIOLATIONS=true
 * and BAN_DURATION > 0 on the librechat service) and keeps a second fast-path
 * entry under the "ban" namespace.
 */
const banKey = (id: string) => `BANS:${id}`;
const banCacheKeys = (id: string) => [banKey(id), `ban:${id}`, `ban:ban_cache:user:${id}`];

function parseBan(doc: Document | null | undefined, now = Date.now()): BanInfo | null {
  if (!doc) return null;
  try {
    const wrapped = typeof doc.value === "string" ? JSON.parse(doc.value) : doc.value;
    const expires = typeof wrapped?.expires === "number" ? wrapped.expires : null;
    const expiresAt = Number(wrapped?.value?.expiresAt) || expires;
    if (expiresAt && expiresAt <= now) return null;
    return { active: true, expiresAt: expiresAt || null };
  } catch {
    return { active: true, expiresAt: null };
  }
}

async function bansFor(ids: string[]): Promise<Map<string, BanInfo>> {
  const result = new Map<string, BanInfo>();
  if (!ids.length) return result;
  const logs = await collection("logs");
  const docs = await logs.find({ key: { $in: ids.map(banKey) } }).toArray();
  for (const doc of docs) {
    const info = parseBan(doc);
    if (info) result.set(String(doc.key).slice("BANS:".length), info);
  }
  return result;
}

export async function banUser(rawId: string, durationMs: number | null, actingAdminId: string) {
  const oid = toObjectId(rawId);
  // Canonical lowercase hex: the ban key and the self check both compare strings.
  const id = oid.toHexString();
  if (id === actingAdminId) throw new HttpError(400, "You cannot ban yourself");
  const user = await (await collection("users")).findOne({ _id: oid }, { projection: { email: 1 } });
  if (!user) throw new HttpError(404, "User not found");
  if (durationMs !== null && (!Number.isFinite(durationMs) || durationMs <= 0)) {
    throw new HttpError(400, "Ban duration must be positive");
  }

  const now = Date.now();
  const expires = durationMs === null ? undefined : now + durationMs;
  // Same shape LibreChat's own ban-user script writes; a missing expiresAt means permanent.
  const value = {
    type: "concurrent",
    violation_count: 20,
    duration: durationMs ?? 0,
    ...(expires ? { expiresAt: expires } : {}),
    source: "librepanel",
  };
  const key = banKey(id);
  const logs = await collection("logs");
  await logs.updateOne(
    { key },
    { $set: { key, value: JSON.stringify({ value, expires }), expiresAt: expires ? new Date(expires) : null } },
    { upsert: true },
  );
  // Stale fast-path entries would otherwise keep an older, shorter expiry.
  await logs.deleteMany({ key: { $in: banCacheKeys(id).slice(1) } });
  const sessions = await (await collection("sessions")).deleteMany({ user: oid });
  return { email: String(user.email), expiresAt: expires ?? null, sessionsDeleted: sessions.deletedCount };
}

export async function unbanUser(rawId: string) {
  const id = toObjectId(rawId).toHexString();
  const logs = await collection("logs");
  const result = await logs.deleteMany({ key: { $in: banCacheKeys(id) } });
  return { removed: result.deletedCount };
}

/* ------------------------------- reads --------------------------------- */

function toPanelUser(doc: Document, credits: number | null, ban: BanInfo | null): PanelUser {
  return {
    id: String(doc._id),
    name: String(doc.name ?? ""),
    username: String(doc.username ?? ""),
    email: String(doc.email ?? ""),
    emailVerified: Boolean(doc.emailVerified),
    provider: String(doc.provider ?? "local"),
    role: String(doc.role ?? "USER"),
    twoFactorEnabled: Boolean(doc.twoFactorEnabled),
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : null,
    tokenCredits: credits,
    ban,
  };
}

async function enrich(docs: Document[]): Promise<PanelUser[]> {
  const oids = docs.map((d) => d._id as ObjectId);
  const [balances, bans] = await Promise.all([
    (await collection("balances"))
      .find({ user: { $in: oids } }, { projection: { user: 1, tokenCredits: 1 }, sort: { _id: 1 } })
      .toArray(),
    bansFor(oids.map(String)),
  ]);
  const creditsByUser = new Map<string, number>();
  for (const b of balances) {
    const key = String(b.user);
    // First doc by _id wins, matching how LibreChat's set-balance picks one.
    if (!creditsByUser.has(key)) creditsByUser.set(key, Number(b.tokenCredits ?? 0));
  }
  return docs.map((d) =>
    toPanelUser(d, creditsByUser.get(String(d._id)) ?? null, bans.get(String(d._id)) ?? null),
  );
}

export async function listUsers(opts: { search?: string; limit?: number; skip?: number } = {}) {
  const users = await collection("users");
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const skip = Math.max(opts.skip ?? 0, 0);
  const filter: Filter<Document> = {};
  const search = opts.search?.trim();
  if (search) {
    const re = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ email: re }, { name: re }, { username: re }];
  }
  const [docs, total] = await Promise.all([
    users
      .find(filter, { projection: SAFE_PROJECTION })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    users.countDocuments(filter),
  ]);
  return { users: await enrich(docs), total, limit, skip };
}

export async function getUser(id: string): Promise<PanelUser> {
  const doc = await (await collection("users")).findOne(
    { _id: toObjectId(id) },
    { projection: SAFE_PROJECTION },
  );
  if (!doc) throw new HttpError(404, "User not found");
  return (await enrich([doc]))[0];
}

export async function findUserByEmail(email: string): Promise<PanelUser | null> {
  const doc = await (await collection("users")).findOne(
    { email: email.trim().toLowerCase() },
    { projection: SAFE_PROJECTION },
  );
  return doc ? (await enrich([doc]))[0] : null;
}

/* ------------------------------- writes -------------------------------- */

export type CreateUserInput = { email: string; name?: string; username?: string; password: string };

export async function createUser(input: CreateUserInput) {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "Invalid email address");
  validatePassword(input.password);
  const username = (input.username ?? "").trim().toLowerCase();
  const name = (input.name ?? "").trim() || email.split("@")[0];

  const users = await collection("users");
  const duplicate = await users.findOne(
    { $or: [{ email }, ...(username ? [{ username }] : [])] },
    { projection: { email: 1 } },
  );
  if (duplicate) {
    throw new HttpError(
      409,
      duplicate.email === email ? "A user with this email already exists" : "Username is taken",
    );
  }

  const now = new Date();
  const password = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const inserted = await users.insertOne({
    name,
    username,
    email,
    emailVerified: true,
    password,
    provider: "local",
    role: "USER",
    plugins: [],
    twoFactorEnabled: false,
    termsAccepted: false,
    createdAt: now,
    updatedAt: now,
    __v: 0,
  });

  // Mirror LibreChat's first-login behaviour so the user starts with the configured balance.
  let balanceCreated = false;
  let startBalance: number | null = null;
  const balance = await getBalanceConfig().catch(() => null);
  if (balance?.enabled) {
    startBalance = balance.startBalance;
    const doc: Document = {
      user: inserted.insertedId,
      tokenCredits: balance.startBalance,
      lastRefill: now,
    };
    if (balance.autoRefillEnabled) {
      doc.autoRefillEnabled = true;
      doc.refillIntervalValue = balance.refillIntervalValue;
      doc.refillIntervalUnit = balance.refillIntervalUnit;
      doc.refillAmount = balance.refillAmount;
      if (balance.refillMode) doc.refillMode = balance.refillMode;
    }
    await (await collection("balances")).insertOne(doc);
    balanceCreated = true;
  }

  return { id: String(inserted.insertedId), email, name, username, balanceCreated, startBalance };
}

/**
 * New hash + credentialsChangedAt, then kill sessions and passkeys so existing
 * logins die. LibreChat caches user docs briefly, so allow a few minutes.
 */
export async function resetPassword(id: string, newPassword: string) {
  validatePassword(newPassword);
  const oid = toObjectId(id);
  const users = await collection("users");
  const now = new Date();
  const password = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  const result = await users.updateOne(
    { _id: oid },
    { $set: { password, credentialsChangedAt: now, updatedAt: now } },
  );
  if (!result.matchedCount) throw new HttpError(404, "User not found");
  const [sessions, passkeys] = await Promise.all([
    (await collection("sessions")).deleteMany({ user: oid }),
    (await collection("passkeys")).deleteMany({ user: oid }),
  ]);
  return { sessionsDeleted: sessions.deletedCount, passkeysDeleted: passkeys.deletedCount };
}

async function assertNotLastAdmin(oid: ObjectId) {
  const users = await collection("users");
  const otherAdmins = await users.countDocuments({ role: "ADMIN", _id: { $ne: oid } });
  if (otherAdmins === 0) throw new HttpError(400, "This is the only admin account");
}

export async function setRole(rawId: string, role: Role, actingAdminId: string) {
  if (role !== "ADMIN" && role !== "USER") throw new HttpError(400, "Role must be ADMIN or USER");
  const oid = toObjectId(rawId);
  const id = oid.toHexString();
  if (role === "USER") {
    if (id === actingAdminId) throw new HttpError(400, "You cannot remove your own admin role");
    await assertNotLastAdmin(oid);
  }
  const result = await (await collection("users")).updateOne(
    { _id: oid },
    { $set: { role, updatedAt: new Date() } },
  );
  if (!result.matchedCount) throw new HttpError(404, "User not found");
  return { role };
}

/**
 * Database-level cascade modelled on LibreChat's account erasure
 * (packages/api/src/user/erasure.ts). It removes the user's documents from
 * MongoDB only. It does NOT delete uploaded file blobs from disk/S3, RAG
 * vectors, MCP OAuth grants, or running agent schedules, which LibreChat's own
 * `npm run delete-user` handles. Prefer banning; use this to purge records.
 *
 * LibreChat stores the user reference inconsistently (string in some
 * collections, ObjectId in others), so every filter matches both forms.
 */
export async function deleteUser(
  rawId: string,
  opts: { deleteTransactions: boolean },
  actingAdminId: string,
) {
  const oid = toObjectId(rawId);
  const id = oid.toHexString();
  if (id === actingAdminId) throw new HttpError(400, "You cannot delete your own account");
  const users = await collection("users");
  const user = await users.findOne({ _id: oid }, { projection: { email: 1, role: 1 } });
  if (!user) throw new HttpError(404, "User not found");
  if (user.role === "ADMIN") await assertNotLastAdmin(oid);

  const either = { $in: [oid, id] as unknown[] };
  const plan: Array<[collectionName: string, filter: Filter<Document>]> = [
    ["conversations", { user: either }],
    ["messages", { user: either }],
    ["files", { user: either }],
    ["sessions", { user: either }],
    ["passkeys", { user: either }],
    ["keys", { userId: either }],
    ...(opts.deleteTransactions ? ([["transactions", { user: either }]] as typeof plan) : []),
    ["balances", { user: either }],
    ["presets", { user: either }],
    ["pluginauths", { userId: either }],
    ["toolcalls", { user: either }],
    ["conversationtags", { user: either }],
    ["memoryentries", { userId: either }],
    ["sharedlinks", { user: either }],
    ["agents", { author: either }],
    ["assistants", { user: either }],
    ["prompts", { author: either }],
    ["promptgroups", { author: either }],
    ["actions", { user: either }],
    ["tokens", { userId: either }],
    ["aclentries", { principalType: "user", principalId: either }],
  ];

  const existing = new Set(
    (await (await db()).listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name),
  );
  const deleted: Record<string, number> = {};
  for (const [name, filter] of plan) {
    if (!existing.has(name)) continue;
    const result = await (await collection(name)).deleteMany(filter);
    if (result.deletedCount) deleted[name] = result.deletedCount;
  }
  if (existing.has("groups")) {
    const groups = await collection("groups");
    await groups.updateMany({ memberIds: id }, { $pull: { memberIds: id } as Document });
  }
  await (await collection("logs")).deleteMany({ key: { $in: banCacheKeys(id) } });

  // The user document goes last so a failure above can simply be retried.
  const result = await users.deleteOne({ _id: oid });
  return {
    email: String(user.email),
    userDeleted: result.deletedCount === 1,
    deleted,
    transactionsKept: !opts.deleteTransactions,
  };
}

/* --------------------------- profile & access --------------------------- */

export type ProfileInput = { name?: string; username?: string; email?: string; emailVerified?: boolean; provider?: string };

/** Edits the fields an admin may change by hand. Email and username stay unique. */
export async function updateProfile(id: string, input: ProfileInput) {
  const oid = toObjectId(id);
  const users = await collection("users");
  const current = await users.findOne({ _id: oid }, { projection: SAFE_PROJECTION });
  if (!current) throw new HttpError(404, "User not found");

  const set: Document = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new HttpError(400, "Name cannot be empty");
    if (name !== current.name) set.name = name;
  }
  if (input.username !== undefined) {
    const username = input.username.trim().toLowerCase();
    if (username !== String(current.username ?? "")) {
      if (username && (await users.findOne({ username, _id: { $ne: oid } }, { projection: { _id: 1 } }))) {
        throw new HttpError(409, "Username is taken");
      }
      set.username = username;
    }
  }
  if (input.email !== undefined) {
    const email = input.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, "Invalid email address");
    if (email !== current.email) {
      if (await users.findOne({ email, _id: { $ne: oid } }, { projection: { _id: 1 } })) {
        throw new HttpError(409, "A user with this email already exists");
      }
      set.email = email;
    }
  }
  if (input.emailVerified !== undefined && input.emailVerified !== Boolean(current.emailVerified)) {
    set.emailVerified = input.emailVerified;
  }

  if (input.provider !== undefined && input.provider !== String(current.provider ?? "local")) {
    if (!(SIGN_IN_PROVIDER_IDS as readonly string[]).includes(input.provider)) throw new HttpError(400, "Unknown sign-in method");
    set.provider = input.provider;
  }

  const changed = Object.keys(set);
  if (changed.length) await users.updateOne({ _id: oid }, { $set: { ...set, updatedAt: new Date() } });
  return { user: await getUser(id), changed };
}

export type SessionInfo = { id: string; createdAt: string | null; expiresAt: string | null };

/** Refresh-token sessions. The token hashes themselves are never returned. */
export async function listSessions(id: string): Promise<SessionInfo[]> {
  const oid = toObjectId(id);
  const docs = await (await collection("sessions"))
    .find({ user: oid }, { projection: { expiration: 1 } })
    .sort({ _id: -1 })
    .limit(100)
    .toArray();
  return docs.map((d) => ({
    id: String(d._id),
    createdAt: typeof (d._id as ObjectId).getTimestamp === "function" ? (d._id as ObjectId).getTimestamp().toISOString() : null,
    expiresAt: d.expiration instanceof Date ? d.expiration.toISOString() : null,
  }));
}

/**
 * Deletes every refresh-token session. The short-lived access token the browser
 * already holds keeps working until it expires (15 minutes by default).
 */
export async function revokeSessions(id: string) {
  const oid = toObjectId(id);
  const user = await (await collection("users")).findOne({ _id: oid }, { projection: { email: 1 } });
  if (!user) throw new HttpError(404, "User not found");
  const result = await (await collection("sessions")).deleteMany({ user: oid });
  return { email: String(user.email), sessionsDeleted: result.deletedCount };
}

/** Same field resets as LibreChat's own "disable 2FA", for a user who lost their device. */
export async function resetTwoFactor(id: string) {
  const oid = toObjectId(id);
  const result = await (await collection("users")).findOneAndUpdate(
    { _id: oid },
    {
      $set: {
        twoFactorEnabled: false,
        totpSecret: null,
        backupCodes: [],
        pendingTotpSecret: null,
        pendingBackupCodes: [],
        updatedAt: new Date(),
      },
    },
    { projection: { email: 1 }, returnDocument: "before", includeResultMetadata: false },
  );
  if (!result) throw new HttpError(404, "User not found");
  return { email: String(result.email) };
}

/* ------------------------------ ban list -------------------------------- */

export type BanEntry = {
  /** What LibreChat banned: a user id, or an IP address for anonymous abuse. */
  key: string;
  kind: "user" | "ip";
  userId: string | null;
  email: string | null;
  name: string | null;
  expiresAt: number | null;
  /** "librepanel" for bans set here; LibreChat's violation type otherwise. */
  source: string | null;
};

export async function listBans(): Promise<BanEntry[]> {
  const logs = await collection("logs");
  const docs = await logs.find({ key: { $regex: "^BANS:" } }).limit(500).toArray();
  const now = Date.now();
  const entries: BanEntry[] = [];
  for (const doc of docs) {
    const info = parseBan(doc, now);
    if (!info) continue;
    const key = String(doc.key).slice("BANS:".length);
    let source: string | null = null;
    try {
      const wrapped = typeof doc.value === "string" ? JSON.parse(doc.value) : doc.value;
      source = wrapped?.value?.source ?? wrapped?.value?.type ?? null;
    } catch {
      source = null;
    }
    const isUser = /^[0-9a-f]{24}$/i.test(key);
    entries.push({ key, kind: isUser ? "user" : "ip", userId: isUser ? key : null, email: null, name: null, expiresAt: info.expiresAt, source });
  }
  const ids = entries.filter((e) => e.userId).map((e) => toObjectId(e.userId!.toLowerCase()));
  if (ids.length) {
    const users = await (await collection("users"))
      .find({ _id: { $in: ids } }, { projection: { email: 1, name: 1 } })
      .toArray();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    for (const e of entries) {
      const u = e.userId ? byId.get(e.userId.toLowerCase()) : undefined;
      if (u) {
        e.email = String(u.email ?? "");
        e.name = String(u.name ?? "");
      }
    }
  }
  return entries.sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity));
}

/** Lifts a ban by its raw key, which also covers IP bans that have no user. */
export async function removeBan(key: string) {
  if (!key || key.length > 100 || /[\s$]/.test(key)) throw new HttpError(400, "Invalid ban key");
  const logs = await collection("logs");
  const result = await logs.deleteMany({ key: { $in: banCacheKeys(key) } });
  return { removed: result.deletedCount };
}
