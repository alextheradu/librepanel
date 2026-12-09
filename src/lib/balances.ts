import type { Document } from "mongodb";
import { HttpError } from "./errors";
import { collection, toObjectId } from "./mongo";

export type BalanceRecord = {
  userId: string;
  exists: boolean;
  tokenCredits: number;
  autoRefillEnabled: boolean;
  refillIntervalValue: number | null;
  refillIntervalUnit: string | null;
  refillAmount: number | null;
  refillMode: string | null;
  lastRefill: string | null;
};

function toRecord(userId: string, doc: Document | null): BalanceRecord {
  return {
    userId,
    exists: Boolean(doc),
    tokenCredits: Number(doc?.tokenCredits ?? 0),
    autoRefillEnabled: Boolean(doc?.autoRefillEnabled),
    refillIntervalValue: doc?.refillIntervalValue ?? null,
    refillIntervalUnit: doc?.refillIntervalUnit ?? null,
    refillAmount: doc?.refillAmount ?? null,
    refillMode: doc?.refillMode ?? null,
    lastRefill: doc?.lastRefill instanceof Date ? doc.lastRefill.toISOString() : null,
  };
}

export async function getBalance(userId: string): Promise<BalanceRecord> {
  const oid = toObjectId(userId);
  const doc = await (await collection("balances")).findOne({ user: oid }, { sort: { _id: 1 } });
  return toRecord(userId, doc);
}

/**
 * Same writes as LibreChat's `npm run set-balance`: overwrite tokenCredits on the
 * user's first balance doc; if there is none, upsert one keyed by the user's _id
 * (which keeps concurrent creates from producing duplicates).
 */
export async function setBalance(userId: string, tokenCredits: number): Promise<BalanceRecord> {
  if (!Number.isFinite(tokenCredits) || tokenCredits < 0) {
    throw new HttpError(400, "Balance must be zero or more");
  }
  if (tokenCredits > 1e12) throw new HttpError(400, "Balance is unreasonably large");
  const oid = toObjectId(userId);
  const user = await (await collection("users")).findOne({ _id: oid }, { projection: { _id: 1 } });
  if (!user) throw new HttpError(404, "User not found");

  const credits = Math.round(tokenCredits);
  const balances = await collection("balances");
  let doc = await balances.findOneAndUpdate(
    { user: oid },
    { $set: { tokenCredits: credits } },
    { sort: { _id: 1 }, returnDocument: "after" },
  );
  if (!doc) {
    doc = await balances.findOneAndUpdate(
      { _id: oid },
      { $set: { tokenCredits: credits }, $setOnInsert: { user: oid } },
      { upsert: true, returnDocument: "after" },
    );
  }
  return toRecord(userId, doc);
}

/**
 * Adds to (or, with a negative amount, takes from) a balance, the way LibreChat's
 * `npm run add-balance` does: a `credits` transaction with context "admin" plus
 * an increment. The balance never goes below zero.
 */
export async function adjustBalance(userId: string, deltaCredits: number) {
  if (!Number.isFinite(deltaCredits) || deltaCredits === 0) throw new HttpError(400, "Amount must not be zero");
  if (Math.abs(deltaCredits) > 1e12) throw new HttpError(400, "Amount is unreasonably large");
  const oid = toObjectId(userId);
  const user = await (await collection("users")).findOne({ _id: oid }, { projection: { _id: 1 } });
  if (!user) throw new HttpError(404, "User not found");

  const delta = Math.round(deltaCredits);
  const balances = await collection("balances");
  const before = await balances.findOne({ user: oid }, { sort: { _id: 1 }, projection: { tokenCredits: 1 } });
  const clamp: Document[] = [
    { $set: { tokenCredits: { $max: [0, { $add: [{ $ifNull: ["$tokenCredits", 0] }, delta] }] } } },
  ];
  let doc = before ? await balances.findOneAndUpdate({ _id: before._id }, clamp, { returnDocument: "after" }) : null;
  if (!doc) {
    doc = await balances.findOneAndUpdate(
      { _id: oid },
      { $set: { tokenCredits: Math.max(0, delta) }, $setOnInsert: { user: oid } },
      { upsert: true, returnDocument: "after" },
    );
  }
  const previous = Number(before?.tokenCredits ?? 0);
  const record = toRecord(userId, doc);
  const applied = record.tokenCredits - previous;
  if (applied !== 0) {
    const now = new Date();
    await (await collection("transactions")).insertOne({
      user: oid,
      tokenType: "credits",
      context: "admin",
      rawAmount: applied,
      rate: 1,
      tokenValue: applied,
      createdAt: now,
      updatedAt: now,
      __v: 0,
    });
  }
  return { balance: record, previousCredits: previous, appliedCredits: applied };
}

export type TransactionRow = {
  id: string;
  createdAt: string | null;
  tokenType: string;
  model: string | null;
  context: string | null;
  /** Tokens for prompt/completion rows; credits for `credits` rows. */
  rawAmount: number;
  /** Signed credits: negative is spend, positive is a top-up. */
  tokenValue: number;
  conversationId: string | null;
};

export async function listTransactions(userId: string, opts: { limit?: number; skip?: number } = {}) {
  const oid = toObjectId(userId);
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 200);
  const skip = Math.max(opts.skip ?? 0, 0);
  const transactions = await collection("transactions");
  const filter = { user: oid };
  const [docs, total] = await Promise.all([
    transactions.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).toArray(),
    transactions.countDocuments(filter),
  ]);
  const rows: TransactionRow[] = docs.map((d) => ({
    id: String(d._id),
    createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : null,
    tokenType: String(d.tokenType ?? ""),
    model: typeof d.model === "string" ? d.model : null,
    context: typeof d.context === "string" ? d.context : null,
    rawAmount: Number(d.rawAmount ?? 0),
    tokenValue: Number(d.tokenValue ?? 0),
    conversationId: typeof d.conversationId === "string" ? d.conversationId : null,
  }));
  return { transactions: rows, total, limit, skip };
}
