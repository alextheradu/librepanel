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
