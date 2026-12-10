"use client";

import { Boxes, DollarSign, MessagesSquare, Plus, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { BarChart } from "@/components/bar-chart";
import { openCommandPalette } from "@/components/command-palette";
import { RedeployButton } from "@/components/redeploy";
import { RestartServiceButton } from "@/components/restart";
import { Badge, Button, ButtonLink, Card, EmptyState, Notice, PageHeader, Spinner, Stats, Table, Td, Th } from "@/components/ui";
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

const spendHead = (first: string) => (
  <>
    <Th>{first}</Th>
    <Th align="right">Spend</Th>
  </>
);

export default function OverviewPage() {
  const { data, error, loading } = useApi<Overview>("/api/overview");
  const actions = useUserActions();

  return (
    <>
      <PageHeader title="Overview" description="The last 30 days across your LibreChat instance." />
      <div className="space-y-6">
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => actions.open({ type: "create" })}>
            <Plus aria-hidden /> New user
          </Button>
          <Button onClick={openCommandPalette} title="Find a user, then add, subtract or set their balance">
            <DollarSign aria-hidden /> Top up a balance
          </Button>
          <ButtonLink href="/models">
            <Boxes aria-hidden /> Add a model
          </ButtonLink>
          <ButtonLink href="/settings">
            <SlidersHorizontal aria-hidden /> Settings
          </ButtonLink>
          <ButtonLink href="/chats">
            <MessagesSquare aria-hidden /> Chats
          </ButtonLink>
          <RestartServiceButton service="librechat" label="Restart LibreChat" />
          <RedeployButton reason="redeploy from overview" />
        </div>

        {error && <Notice tone="danger" title="Could not load the overview">{error}</Notice>}
        {loading && !data && <Spinner />}

        {data && (
          <>
            {data.attention.length > 0 && (
              <section aria-labelledby="attention-title" className="min-w-0">
                <h2 id="attention-title" className="mb-2.5 px-1 text-[15px] leading-snug font-semibold tracking-[-0.01em]">
                  Needs attention
                </h2>
                {/* One surface. Each notice is the same color as it, so only the hairlines divide them. */}
                <ul className="overflow-hidden rounded-xl bg-surface">
                  {data.attention.map((a, i) => (
                    <li key={a.id}>
                      {i > 0 && <div aria-hidden className="ml-[54px] h-px bg-border" />}
                      <Notice
                        tone={a.tone}
                        title={a.title}
                        action={
                          <ButtonLink href={a.href} size="sm" className="max-sm:ml-10">
                            {a.linkLabel}
                          </ButtonLink>
                        }
                      >
                        {a.detail}
                      </Notice>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <Stats
              items={[
                {
                  label: "Users",
                  value: formatNumber(data.userCount),
                  sub: `${data.adminCount} admin${data.adminCount === 1 ? "" : "s"}`,
                },
                {
                  label: "Spend, 30 days",
                  value: formatCredits(data.usage.totals.spendCredits),
                  sub: `${formatNumber(data.usage.totals.transactions)} transactions`,
                },
                {
                  label: "Tokens, 30 days",
                  value: formatCompact(data.usage.totals.promptTokens + data.usage.totals.completionTokens),
                  sub: `${formatCompact(data.usage.totals.promptTokens)} in · ${formatCompact(data.usage.totals.completionTokens)} out`,
                },
                {
                  label: "Outstanding balances",
                  value: formatCredits(data.outstandingCredits),
                  sub:
                    data.balanceEnabled === null
                      ? "librechat.yaml not readable"
                      : data.balanceEnabled
                        ? "Balances are enforced"
                        : "Balances are not enforced",
                },
              ]}
            />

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

            <div className="grid gap-x-4 gap-y-6 lg:grid-cols-2">
              <Card
                title="Top users"
                flush
                actions={
                  <ButtonLink href="/usage" variant="plain" size="sm" className="-my-1">
                    All usage
                  </ButtonLink>
                }
              >
                {data.usage.topUsers.length ? (
                  <Table head={spendHead("User")}>
                    {data.usage.topUsers.map((u) => (
                      <tr key={u.userId}>
                        {/* The link fills its cell, so most of the row opens the user. */}
                        <Td className="w-full max-w-0 p-0!">
                          <Link href={`/users/${u.userId}`} className="block truncate px-4 py-2.5 focus-visible:-outline-offset-2">
                            {u.email ?? u.userId}
                          </Link>
                        </Td>
                        <Td align="right">{formatCredits(u.spendCredits)}</Td>
                      </tr>
                    ))}
                  </Table>
                ) : (
                  <EmptyState title="No usage yet">The people who spend the most in the last 30 days appear here.</EmptyState>
                )}
              </Card>
              <Card title="Top models" flush>
                {data.usage.topModels.length ? (
                  <Table head={spendHead("Model")}>
                    {data.usage.topModels.map((m) => (
                      <tr key={m.model}>
                        <Td className="w-full max-w-0 truncate font-mono text-[13px]">{m.model}</Td>
                        <Td align="right">{formatCredits(m.spendCredits)}</Td>
                      </tr>
                    ))}
                  </Table>
                ) : (
                  <EmptyState title="No usage yet">The models that cost the most in the last 30 days appear here.</EmptyState>
                )}
              </Card>
            </div>

            <Card title="Integrations">
              <ul className="flex flex-wrap gap-x-8 gap-y-2.5 text-sm">
                <li className="flex items-center gap-2">
                  <span className="font-mono text-[13px]">librechat.yaml</span>
                  <Badge tone={data.integrations.config ? "ok" : "warn"}>{data.integrations.config ? "mounted" : "LIBRECHAT_YAML_PATH not set"}</Badge>
                </li>
                <li className="flex items-center gap-2">
                  Dokploy <Badge tone={data.integrations.dokploy ? "ok" : "warn"}>{data.integrations.dokploy ? "configured" : "not configured"}</Badge>
                </li>
                <li className="flex items-center gap-2">
                  AI assistant <Badge tone={data.integrations.ai ? "ok" : "warn"}>{data.integrations.ai ? "configured" : "AI_GATEWAY_API_KEY not set"}</Badge>
                </li>
              </ul>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
