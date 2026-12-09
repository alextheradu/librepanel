import type { Document } from "mongodb";
import { collection, toObjectId } from "./mongo";

export type UsageRow = {
  spendCredits: number;
  promptTokens: number;
  completionTokens: number;
  transactions: number;
};

export type UsageReport = {
  from: string;
  to: string;
  days: number;
  totals: UsageRow & { creditsAdded: number };
  /** How spend rows are signed in this database. LibreChat writes spend as negative values. */
  signCheck: { negative: number; positive: number; zero: number; asExpected: boolean };
  byUser: Array<UsageRow & { userId: string; email: string | null; name: string | null }>;
  byModel: Array<UsageRow & { model: string }>;
  byDay: Array<{ day: string; spendCredits: number; transactions: number }>;
};

const DAY_MS = 86_400_000;

// Magnitudes are summed with $abs so the report stays correct whichever way a
// LibreChat version signs spend; `signCheck` reports what the data actually holds.
const abs = (field: string) => ({ $abs: { $ifNull: [field, 0] } });
const tokensOf = (type: string) => ({
  $sum: { $cond: [{ $eq: ["$tokenType", type] }, abs("$rawAmount"), 0] },
});
const rowGroup = {
  spendCredits: { $sum: abs("$tokenValue") },
  promptTokens: tokensOf("prompt"),
  completionTokens: tokensOf("completion"),
  transactions: { $sum: 1 },
};

function toRow(doc: Document | undefined): UsageRow {
  return {
    spendCredits: Number(doc?.spendCredits ?? 0),
    promptTokens: Number(doc?.promptTokens ?? 0),
    completionTokens: Number(doc?.completionTokens ?? 0),
    transactions: Number(doc?.transactions ?? 0),
  };
}

export async function getUsage(opts: { days?: number; userId?: string } = {}): Promise<UsageReport> {
  const days = Math.min(Math.max(Math.floor(opts.days ?? 30), 1), 366);
  // Whole UTC days, ending with today.
  const todayStart = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const from = new Date(todayStart - (days - 1) * DAY_MS);
  const to = new Date(todayStart + DAY_MS);

  const match: Document = { createdAt: { $gte: from, $lt: to } };
  if (opts.userId) match.user = toObjectId(opts.userId);
  const spendMatch = { ...match, tokenType: { $in: ["prompt", "completion"] } };

  const transactions = await collection("transactions");
  const [facets] = await transactions
    .aggregate([
      { $match: spendMatch },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                ...rowGroup,
                negative: { $sum: { $cond: [{ $lt: ["$tokenValue", 0] }, 1, 0] } },
                positive: { $sum: { $cond: [{ $gt: ["$tokenValue", 0] }, 1, 0] } },
              },
            },
          ],
          byUser: [
            { $group: { _id: "$user", ...rowGroup } },
            { $sort: { spendCredits: -1 } },
            { $limit: 200 },
            {
              $lookup: {
                from: "users",
                localField: "_id",
                foreignField: "_id",
                pipeline: [{ $project: { email: 1, name: 1 } }],
                as: "u",
              },
            },
          ],
          byModel: [
            { $group: { _id: "$model", ...rowGroup } },
            { $sort: { spendCredits: -1 } },
            { $limit: 100 },
          ],
          byDay: [
            {
              $group: {
                _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } },
                spendCredits: { $sum: abs("$tokenValue") },
                transactions: { $sum: 1 },
              },
            },
          ],
        },
      },
    ])
    .toArray();

  const [added] = await transactions
    .aggregate([
      { $match: { ...match, tokenType: "credits", tokenValue: { $gt: 0 } } },
      { $group: { _id: null, credits: { $sum: "$tokenValue" } } },
    ])
    .toArray();

  const totalsDoc = facets?.totals?.[0] as Document | undefined;
  const totals = toRow(totalsDoc);
  const negative = Number(totalsDoc?.negative ?? 0);
  const positive = Number(totalsDoc?.positive ?? 0);

  const dayMap = new Map<string, Document>(
    ((facets?.byDay ?? []) as Document[]).map((d) => [String(d._id), d]),
  );
  const byDay = Array.from({ length: days }, (_, i) => {
    const day = new Date(from.getTime() + i * DAY_MS).toISOString().slice(0, 10);
    const doc = dayMap.get(day);
    return {
      day,
      spendCredits: Number(doc?.spendCredits ?? 0),
      transactions: Number(doc?.transactions ?? 0),
    };
  });

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    days,
    totals: { ...totals, creditsAdded: Number(added?.credits ?? 0) },
    signCheck: {
      negative,
      positive,
      zero: totals.transactions - negative - positive,
      asExpected: positive === 0,
    },
    byUser: ((facets?.byUser ?? []) as Document[]).map((d) => ({
      userId: String(d._id),
      email: d.u?.[0]?.email ?? null,
      name: d.u?.[0]?.name ?? null,
      ...toRow(d),
    })),
    byModel: ((facets?.byModel ?? []) as Document[]).map((d) => ({
      model: d._id ? String(d._id) : "(unknown)",
      ...toRow(d),
    })),
    byDay,
  };
}
