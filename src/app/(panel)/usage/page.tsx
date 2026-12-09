"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { BarChart } from "@/components/bar-chart";
import { Card, Notice, PageHeader, Select, Spinner, Table, Td, Th } from "@/components/ui";
import { useApi } from "@/lib/client";
import { formatCredits, formatNumber } from "@/lib/money";

type Row = { spendCredits: number; promptTokens: number; completionTokens: number; transactions: number };

type Usage = {
  from: string;
  days: number;
  totals: Row & { creditsAdded: number };
  signCheck: { negative: number; positive: number; zero: number; asExpected: boolean };
  byUser: Array<Row & { userId: string; email: string | null; name: string | null }>;
  byModel: Array<Row & { model: string }>;
  byDay: Array<{ day: string; spendCredits: number; transactions: number }>;
};

const RANGES = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 365 days" },
];

const head = (first: string) => (
  <>
    <Th>{first}</Th>
    <Th align="right">Spend</Th>
    <Th align="right">Prompt tokens</Th>
    <Th align="right">Completion tokens</Th>
    <Th align="right">Transactions</Th>
  </>
);

function Cells({ row }: { row: Row }) {
  return (
    <>
      <Td align="right" className="font-medium">{formatCredits(row.spendCredits)}</Td>
      <Td align="right">{formatNumber(row.promptTokens)}</Td>
      <Td align="right">{formatNumber(row.completionTokens)}</Td>
      <Td align="right">{formatNumber(row.transactions)}</Td>
    </>
  );
}

export default function UsagePage() {
  const [days, setDays] = useState(30);
  const [user, setUser] = useState<{ id: string; label: string } | null>(null);
  const { data, error, loading } = useApi<Usage>(`/api/usage?days=${days}${user ? `&userId=${user.id}` : ""}`);

  return (
    <>
      <PageHeader
        title="Usage"
        description="Spend from LibreChat's transaction log, converted to US dollars (1,000,000 token credits = $1). Days are UTC."
        actions={
          <div className="w-44">
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Date range">
              {RANGES.map((r) => (
                <option key={r.days} value={r.days}>{r.label}</option>
              ))}
            </Select>
          </div>
        }
      />

      {user && (
        <div className="mb-4">
          <button
            type="button"
            onClick={() => setUser(null)}
            className="inline-flex items-center gap-1.5 rounded-full border border-accent/50 px-3 py-1 text-xs text-accent"
          >
            Only {user.label} <X className="size-3" aria-label="Clear filter" />
          </button>
        </div>
      )}

      {error && <Notice tone="danger" title="Could not load usage">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <div className={`space-y-5 ${loading ? "opacity-60" : ""}`}>
          {!data.signCheck.asExpected && (
            <Notice tone="warn" title="Unexpected sign on spend rows">
              LibreChat records spend as negative values, but {formatNumber(data.signCheck.positive)} of{" "}
              {formatNumber(data.totals.transactions)} prompt/completion rows in this range are positive. Totals here sum magnitudes, so they may overstate spend if those rows are refunds.
            </Notice>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ["Spend", formatCredits(data.totals.spendCredits)],
              ["Prompt tokens", formatNumber(data.totals.promptTokens)],
              ["Completion tokens", formatNumber(data.totals.completionTokens)],
              ["Credits added", formatCredits(data.totals.creditsAdded)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-border bg-surface p-4">
                <p className="text-xs text-muted">{label}</p>
                <p className="mt-1 text-xl font-semibold tracking-tight tabular">{value}</p>
              </div>
            ))}
          </div>

          <Card title="Spend per day" description="US dollars per UTC day">
            <BarChart
              data={data.byDay.map((d) => ({
                label: d.day,
                value: d.spendCredits / 1_000_000,
                detail: `${formatNumber(d.transactions)} transactions`,
              }))}
              format={(v) => formatCredits(v * 1_000_000)}
              valueLabel="Spend"
            />
          </Card>

          {!user && (
            <Card title="By user" description="Select a user to filter the whole page." flush>
              <Table head={head("User")}>
                {data.byUser.map((u) => (
                  <tr key={u.userId}>
                    <Td>
                      <button
                        type="button"
                        className="text-left hover:underline"
                        onClick={() => setUser({ id: u.userId, label: u.email ?? u.userId })}
                      >
                        <span className="block font-medium">{u.email ?? "(deleted user)"}</span>
                        {u.name && <span className="block text-xs text-muted">{u.name}</span>}
                      </button>
                    </Td>
                    <Cells row={u} />
                  </tr>
                ))}
                {!data.byUser.length && (
                  <tr><Td className="text-muted">No usage in this period.</Td><Td /><Td /><Td /><Td /></tr>
                )}
              </Table>
            </Card>
          )}

          <Card title="By model" flush>
            <Table head={head("Model")}>
              {data.byModel.map((m) => (
                <tr key={m.model}>
                  <Td className="font-mono text-xs">{m.model}</Td>
                  <Cells row={m} />
                </tr>
              ))}
              {!data.byModel.length && (
                <tr><Td className="text-muted">No usage in this period.</Td><Td /><Td /><Td /><Td /></tr>
              )}
            </Table>
          </Card>

          <p className="text-xs text-muted">
            Sign check: {formatNumber(data.signCheck.negative)} negative, {formatNumber(data.signCheck.positive)} positive, {formatNumber(data.signCheck.zero)} zero-value spend rows in this range.
          </p>
        </div>
      )}
    </>
  );
}
