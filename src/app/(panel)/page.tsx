"use client";

import { Boxes, DollarSign, MessagesSquare, Plus, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { BarChart } from "@/components/bar-chart";
import { openCommandPalette } from "@/components/command-palette";
import { RedeployButton } from "@/components/redeploy";
import { RestartServiceButton } from "@/components/restart";
import { Badge, Button, Card, Notice, PageHeader, Spinner, Table, Td, Th } from "@/components/ui";
import { useUserActions } from "@/components/user-actions";
import { useApi } from "@/lib/client";
import { formatCompact, formatCredits, formatNumber } from "@/lib/money";

type Row = { spendCredits: number; promptTokens: number; completionTokens: number; transactions: number };

type Overview = {
  userCount: number;
  adminCount: number;
  outstandingCredits: number;
  balanceEnabled: boolean | null;
  usage: {
    totals: Row & { creditsAdded: number };
    byDay: Array<{ day: string; spendCredits: number; transactions: number }>;
    topUsers: Array<Row & { userId: string; email: string | null; name: string | null }>;
    topModels: Array<Row & { model: string }>;
  };
  integrations: { dokploy: boolean; ai: boolean; config: boolean };
  attention: Array<{ id: string; tone: "danger" | "warn" | "neutral"; title: string; detail: string; href: string; linkLabel: string }>;
};

const QUICK_LINK =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-sm font-medium whitespace-nowrap hover:bg-surface-2";

function Stat({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight tabular">{value}</p>
      {sub && <p className="mt-1 text-xs text-muted">{sub}</p>}
    </div>
  );
}

export default function OverviewPage() {
  const { data, error, loading } = useApi<Overview>("/api/overview");
  const actions = useUserActions();

  return (
    <>
      <PageHeader title="Overview" description="The last 30 days across your LibreChat instance." />
      {error && <Notice tone="danger" title="Could not load the overview">{error}</Notice>}
      {loading && !data && <Spinner />}
      <div className="mb-5 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => actions.open({ type: "create" })}>
          <Plus className="size-4" aria-hidden /> New user
        </Button>
        <Button onClick={openCommandPalette} title="Find a user, then add, subtract or set their balance">
          <DollarSign className="size-4" aria-hidden /> Top up a balance
        </Button>
        <Link href="/models" className={QUICK_LINK}>
          <Boxes className="size-4" aria-hidden /> Add a model
        </Link>
        <Link href="/settings" className={QUICK_LINK}>
          <SlidersHorizontal className="size-4" aria-hidden /> Settings
        </Link>
        <Link href="/chats" className={QUICK_LINK}>
          <MessagesSquare className="size-4" aria-hidden /> Chats
        </Link>
        <RestartServiceButton service="librechat" label="Restart LibreChat" />
        <RedeployButton reason="redeploy from overview" />
      </div>
      {data && (
        <div className="space-y-5">
          {data.attention.length > 0 && (
            <div className="space-y-2">
              {data.attention.map((a) => (
                <Notice
                  key={a.id}
                  tone={a.tone}
                  title={a.title}
                  action={<Link href={a.href} className="text-sm whitespace-nowrap underline">{a.linkLabel}</Link>}
                >
                  {a.detail}
                </Notice>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Users" value={formatNumber(data.userCount)} sub={`${data.adminCount} admin${data.adminCount === 1 ? "" : "s"}`} />
            <Stat
              label="Spend, 30 days"
              value={formatCredits(data.usage.totals.spendCredits)}
              sub={`${formatNumber(data.usage.totals.transactions)} transactions`}
            />
            <Stat
              label="Tokens, 30 days"
              value={formatCompact(data.usage.totals.promptTokens + data.usage.totals.completionTokens)}
              sub={`${formatCompact(data.usage.totals.promptTokens)} in · ${formatCompact(data.usage.totals.completionTokens)} out`}
            />
            <Stat
              label="Outstanding balances"
              value={formatCredits(data.outstandingCredits)}
              sub={
                data.balanceEnabled === null
                  ? "librechat.yaml not readable"
                  : data.balanceEnabled
                    ? "Balances are enforced"
                    : "Balances are not enforced"
              }
            />
          </div>

          <Card title="Daily spend" description="US dollars per UTC day">
            <BarChart
              data={data.usage.byDay.map((d) => ({
                label: d.day,
                value: d.spendCredits / 1_000_000,
                detail: `${formatNumber(d.transactions)} transactions`,
              }))}
              format={(v) => formatCredits(v * 1_000_000)}
              valueLabel="Spend"
            />
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Top users" flush actions={<Link href="/usage" className="text-xs text-accent hover:underline">All usage</Link>}>
              <Table head={<><Th>User</Th><Th align="right">Spend</Th></>}>
                {data.usage.topUsers.map((u) => (
                  <tr key={u.userId}>
                    <Td className="max-w-0 truncate">
                      <Link href={`/users/${u.userId}`} className="hover:underline">{u.email ?? u.userId}</Link>
                    </Td>
                    <Td align="right">{formatCredits(u.spendCredits)}</Td>
                  </tr>
                ))}
                {!data.usage.topUsers.length && (
                  <tr><Td className="text-muted">No usage yet.</Td><Td /></tr>
                )}
              </Table>
            </Card>
            <Card title="Top models" flush>
              <Table head={<><Th>Model</Th><Th align="right">Spend</Th></>}>
                {data.usage.topModels.map((m) => (
                  <tr key={m.model}>
                    <Td className="max-w-0 truncate font-mono text-xs">{m.model}</Td>
                    <Td align="right">{formatCredits(m.spendCredits)}</Td>
                  </tr>
                ))}
                {!data.usage.topModels.length && (
                  <tr><Td className="text-muted">No usage yet.</Td><Td /></tr>
                )}
              </Table>
            </Card>
          </div>

          <Card title="Integrations">
            <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <li className="flex items-center gap-2">
                librechat.yaml <Badge tone={data.integrations.config ? "ok" : "warn"}>{data.integrations.config ? "mounted" : "LIBRECHAT_YAML_PATH not set"}</Badge>
              </li>
              <li className="flex items-center gap-2">
                Dokploy <Badge tone={data.integrations.dokploy ? "ok" : "warn"}>{data.integrations.dokploy ? "configured" : "not configured"}</Badge>
              </li>
              <li className="flex items-center gap-2">
                AI assistant <Badge tone={data.integrations.ai ? "ok" : "warn"}>{data.integrations.ai ? "configured" : "AI_GATEWAY_API_KEY not set"}</Badge>
              </li>
            </ul>
          </Card>
        </div>
      )}
    </>
  );
}
