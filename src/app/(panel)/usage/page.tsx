"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { BarChart } from "@/components/bar-chart";
import { Button, Card, EmptyState, Notice, PageHeader, Select, Spinner, Stats, Table, Td, Th } from "@/components/ui";
import { useApi } from "@/lib/client";
import { formatCompact, formatCredits, formatNumber } from "@/lib/money";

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
          <>
            {user && (
              <Button variant="plain" onClick={() => setUser(null)} className="max-w-full bg-accent/12">
                <span className="min-w-0 truncate">Only {user.label}</span> <X aria-label="Clear filter" />
              </Button>
            )}
            <div className="w-44">
              <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Date range">
                {RANGES.map((r) => (
                  <option key={r.days} value={r.days}>{r.label}</option>
                ))}
              </Select>
            </div>
          </>
        }
      />

      {error && <Notice tone="danger" title="Could not load usage">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <div className={`space-y-6 transition-opacity duration-150 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {!data.signCheck.asExpected && (
            <Notice tone="warn" title="Unexpected sign on spend rows">
              LibreChat records spend as negative values, but {formatNumber(data.signCheck.positive)} of{" "}
              {formatNumber(data.totals.transactions)} prompt/completion rows in this range are positive. Totals here sum magnitudes, so they may overstate spend if those rows are refunds.
            </Notice>
          )}

          {/* Token totals are shortened in the strip so a long range cannot overflow it; the exact count sits underneath. */}
          <Stats
            items={[
              {
                label: "Spend",
                value: formatCredits(data.totals.spendCredits),
                sub: `${formatNumber(data.totals.transactions)} transactions`,
              },
              {
                label: "Prompt tokens",
                value: formatCompact(data.totals.promptTokens),
                sub: `${formatNumber(data.totals.promptTokens)} tokens`,
              },
              {
                label: "Completion tokens",
                value: formatCompact(data.totals.completionTokens),
                sub: `${formatNumber(data.totals.completionTokens)} tokens`,
              },
              {
                label: "Credits added",
                value: formatCredits(data.totals.creditsAdded),
                sub: "Added to balances",
              },
            ]}
          />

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
              {data.byUser.length ? (
                <Table head={head("User")}>
                  {data.byUser.map((u) => (
                    <tr key={u.userId}>
                      {/* The button fills its cell, so the filter is an easy target. */}
                      <Td className="p-0!">
                        <button
                          type="button"
                          className="block w-full cursor-pointer px-4 py-2.5 text-left whitespace-nowrap focus-visible:-outline-offset-2"
                          onClick={() => setUser({ id: u.userId, label: u.email ?? u.userId })}
                        >
                          <span className="block font-medium">{u.email ?? "(deleted user)"}</span>
                          {u.name && <span className="block text-xs text-muted">{u.name}</span>}
                        </button>
                      </Td>
                      <Cells row={u} />
                    </tr>
                  ))}
                </Table>
              ) : (
                <EmptyState title="No usage in this period">People appear here once they spend. Try a longer date range.</EmptyState>
              )}
            </Card>
          )}

          <Card title="By model" flush>
            {data.byModel.length ? (
              <Table head={head("Model")}>
                {data.byModel.map((m) => (
                  <tr key={m.model}>
                    <Td className="font-mono text-[13px] whitespace-nowrap">{m.model}</Td>
                    <Cells row={m} />
                  </tr>
                ))}
              </Table>
            ) : (
              <EmptyState title="No usage in this period">Models appear here once they are used. Try a longer date range.</EmptyState>
            )}
          </Card>

          <p className="px-1 text-xs text-muted">
            Sign check: {formatNumber(data.signCheck.negative)} negative, {formatNumber(data.signCheck.positive)} positive, {formatNumber(data.signCheck.zero)} zero-value spend rows in this range.
          </p>
        </div>
      )}
    </>
  );
}
