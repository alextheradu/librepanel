"use client";

import { Ban, ChevronLeft, Receipt } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { formatDate, useApi } from "@/lib/client";
import { formatCompact, formatCredits } from "@/lib/money";
import { useMe } from "./shell";
import { Badge, Button, ButtonLink, Card, EmptyState, Notice, Row, Spinner, Stats, Table, Td, Th } from "./ui";
import { useUserActions, type ActionUser, type UserActionType } from "./user-actions";

type User = ActionUser & { createdAt: string | null };

type Balance = {
  exists: boolean;
  tokenCredits: number;
  autoRefillEnabled: boolean;
  refillIntervalValue: number | null;
  refillIntervalUnit: string | null;
  refillAmount: number | null;
  lastRefill: string | null;
};

type Transactions = {
  transactions: Array<{
    id: string;
    createdAt: string | null;
    tokenType: string;
    model: string | null;
    context: string | null;
    rawAmount: number;
    tokenValue: number;
  }>;
  total: number;
  limit: number;
  skip: number;
};

type Sessions = { sessions: Array<{ id: string; createdAt: string | null; expiresAt: string | null }> };

type Usage = {
  totals: { spendCredits: number; promptTokens: number; completionTokens: number; transactions: number; creditsAdded: number };
  byModel: Array<{ model: string; spendCredits: number; transactions: number }>;
};

const TX_PAGE = 25;

/** A figure that has not arrived yet, or could not be loaded. */
const pending = <span className="text-muted">…</span>;
const unavailable = <span className="text-muted">n/a</span>;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

const notSet = <span className="text-muted">Not set</span>;

function txLabel(t: Transactions["transactions"][number]) {
  if (t.tokenType === "credits") {
    return t.context === "admin" ? "Admin adjustment" : t.context === "autoRefill" ? "Auto-refill" : "Credits";
  }
  return t.tokenType === "prompt" ? "Input" : t.tokenType === "completion" ? "Output" : t.tokenType;
}

function roleLabel(role: string) {
  return role === "ADMIN" ? "Admin" : role === "USER" ? "User" : role;
}

function initialsOf(name: string) {
  const words = name.split(/[\s@._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function UserDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const me = useMe();
  const actions = useUserActions();
  const [txSkip, setTxSkip] = useState(0);

  const base = `/api/users/${id}`;
  const user = useApi<User>(base);
  const balance = useApi<Balance>(`${base}/balance`);
  const tx = useApi<Transactions>(`${base}/transactions?limit=${TX_PAGE}&skip=${txSkip}`);
  const sessions = useApi<Sessions>(`${base}/sessions`);
  const usage = useApi<Usage>(`/api/usage?days=30&userId=${id}`);

  if (user.error) {
    return (
      <Notice
        tone="danger"
        title="Could not load this user"
        action={
          <ButtonLink href="/users" variant="plain" size="sm">
            Back to users
          </ButtonLink>
        }
      >
        {user.error}
      </Notice>
    );
  }
  if (!user.data) return <Spinner />;

  const u = user.data;
  const isSelf = u.id === me?.id;
  const open = (type: UserActionType, onDone?: () => void) => actions.open({ type, user: u, onDone });
  const banned = u.ban?.active;
  const banEnds = u.ban?.expiresAt ? `until ${formatDate(new Date(u.ban.expiresAt).toISOString(), true)}` : "until lifted";
  const title = u.name || u.username || u.email;
  const isAdmin = u.role === "ADMIN";
  const sessionCount = sessions.data?.sessions.length ?? 0;
  const totals = usage.data?.totals;
  const usageFigure = (value: (t: Usage["totals"]) => string) => (totals ? value(totals) : usage.error ? unavailable : pending);

  return (
    <div className="space-y-6">
      <header>
        <ButtonLink href="/users" variant="plain" size="sm" className="-ml-2.5">
          <ChevronLeft aria-hidden /> Users
        </ButtonLink>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-4">
          <div className="flex min-w-0 items-center gap-4">
            <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full bg-fill text-xl font-semibold text-muted">
              {initialsOf(title)}
            </span>
            <div className="min-w-0">
              <h1 className="text-[28px] leading-[1.15] font-bold tracking-[-0.022em] break-words">{title}</h1>
              {title !== u.email && <p className="mt-1 text-[15px] leading-snug break-words text-muted">{u.email}</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge tone={isAdmin ? "accent" : "neutral"}>{roleLabel(u.role)}</Badge>
                {banned ? (
                  <Badge tone="danger">
                    <Ban className="size-3" aria-hidden />
                    Banned {banEnds}
                  </Badge>
                ) : (
                  <Badge tone="ok">Active</Badge>
                )}
                {isSelf && <Badge>You</Badge>}
                {u.twoFactorEnabled && <Badge>2FA on</Badge>}
                {!u.emailVerified && <Badge tone="warn">Email unverified</Badge>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink href={`/chats?user=${u.id}`}>View chats</ButtonLink>
            <Button onClick={() => open("profile")}>Edit profile</Button>
            <Button variant="primary" onClick={() => open("balance")}>
              Change balance
            </Button>
          </div>
        </div>
      </header>

      <Stats
        items={[
          {
            label: "Balance",
            value: balance.data ? (balance.data.exists ? formatCredits(balance.data.tokenCredits) : "None") : balance.error ? unavailable : pending,
            sub: balance.data
              ? balance.data.exists
                ? balance.data.autoRefillEnabled && balance.data.refillAmount
                  ? `Refills ${formatCredits(balance.data.refillAmount)} every ${balance.data.refillIntervalValue} ${balance.data.refillIntervalUnit}`
                  : "No auto-refill"
                : "No balance record yet"
              : undefined,
          },
          { label: "Spend", value: usageFigure((t) => formatCredits(t.spendCredits)), sub: "Last 30 days" },
          { label: "Tokens in", value: usageFigure((t) => formatCompact(t.promptTokens)), sub: "Last 30 days" },
          { label: "Tokens out", value: usageFigure((t) => formatCompact(t.completionTokens)), sub: "Last 30 days" },
        ]}
      />

      {(usage.error || balance.error) && (
        <Notice tone="danger" title={usage.error ? "Could not load usage" : "Could not load the balance"}>
          {usage.error ?? balance.error}
        </Notice>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Details">
          <dl className="divide-y divide-border text-sm">
            <Fact label="Name">{u.name || notSet}</Fact>
            <Fact label="Username">{u.username || notSet}</Fact>
            <Fact label="Email">
              <span title={u.email}>{u.email}</span>
            </Fact>
            <Fact label="Email verified">{u.emailVerified ? "Yes" : "No"}</Fact>
            <Fact label="Signs in with">{u.provider}</Fact>
            <Fact label="Created">{u.createdAt ? formatDate(u.createdAt, true) : <span className="text-muted">Unknown</span>}</Fact>
            <Fact label="User id">
              <span className="font-mono text-xs">{u.id}</span>
            </Fact>
          </dl>
        </Card>

        <Card title="Spend by model" description="The five models this user spent most on in the last 30 days.">
          {!usage.data && !usage.error && <Spinner />}
          {usage.error && <p className="text-[13px] text-muted">Usage could not be loaded.</p>}
          {usage.data &&
            (usage.data.byModel.length > 0 ? (
              <ul className="divide-y divide-border text-sm">
                {usage.data.byModel.slice(0, 5).map((m) => (
                  <li key={m.model} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
                    <span className="min-w-0 truncate font-mono text-[13px]">{m.model}</span>
                    <span className="tabular shrink-0">{formatCredits(m.spendCredits)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted">No usage in the last 30 days.</p>
            ))}
        </Card>
      </div>

      <Card
        flush
        title="Transactions"
        description={balance.data && !balance.data.exists ? "No balance record yet. Changing the balance creates one." : undefined}
      >
        {tx.error && (
          <div className="p-4">
            <Notice tone="danger" title="Could not load transactions">
              {tx.error}
            </Notice>
          </div>
        )}
        {!tx.data && !tx.error && <Spinner />}
        {tx.data && !tx.data.transactions.length && (
          <EmptyState icon={Receipt} title="No transactions yet">
            Usage charges, auto-refills and balance changes you make appear here.
          </EmptyState>
        )}
        {tx.data && tx.data.transactions.length > 0 && (
          <Table
            head={
              <>
                <Th>When</Th>
                <Th>Type</Th>
                <Th>Model</Th>
                <Th align="right">Tokens</Th>
                <Th align="right">Amount</Th>
              </>
            }
          >
            {tx.data.transactions.map((t) => {
              const credit = t.tokenType === "credits";
              const positive = t.tokenValue > 0;
              return (
                <tr key={t.id} className={tx.loading ? "opacity-60" : ""}>
                  <Td className="tabular text-[13px] whitespace-nowrap text-muted">{formatDate(t.createdAt, true)}</Td>
                  <Td className="whitespace-nowrap">{txLabel(t)}</Td>
                  <Td className="font-mono text-[13px] whitespace-nowrap">{t.model}</Td>
                  <Td align="right">{credit ? null : formatCompact(Math.abs(t.rawAmount))}</Td>
                  <Td align="right" className={`whitespace-nowrap ${positive ? "text-ok" : ""}`}>
                    {positive ? "+" : t.tokenValue < 0 ? "−" : ""}
                    {formatCredits(Math.abs(t.tokenValue))}
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
        {tx.data && tx.data.total > TX_PAGE && (
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2 text-xs text-muted">
            <span className="tabular">
              {txSkip + 1}–{Math.min(txSkip + TX_PAGE, tx.data.total)} of {tx.data.total}
            </span>
            <div className="flex gap-2">
              <Button size="sm" disabled={txSkip === 0} onClick={() => setTxSkip(Math.max(0, txSkip - TX_PAGE))}>
                Newer
              </Button>
              <Button size="sm" disabled={txSkip + TX_PAGE >= tx.data.total} onClick={() => setTxSkip(txSkip + TX_PAGE)}>
                Older
              </Button>
            </div>
          </div>
        )}
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card flush title="Sign-in and sessions">
          <div className="inset-rows">
            <Row label="Password" hint="A new password signs them out everywhere.">
              <Button onClick={() => open("password")}>Reset password</Button>
            </Row>
            <Row label="Two-factor sign-in" hint={u.twoFactorEnabled ? "On. Turn it off if they lost their device." : "Not turned on for this account."}>
              <Button
                onClick={() => open("reset2fa")}
                disabled={!u.twoFactorEnabled}
                title={u.twoFactorEnabled ? undefined : "Two-factor sign-in is not turned on for this account"}
              >
                Turn off 2FA
              </Button>
            </Row>
            <div>
              <Row
                label="Saved sessions"
                hint={sessions.data ? (sessionCount ? `${sessionCount} saved session${sessionCount === 1 ? "" : "s"}` : "None") : sessions.error ? "Could not load sessions." : "Loading…"}
              >
                <Button onClick={() => open("signout")} disabled={!sessionCount}>
                  Sign out everywhere
                </Button>
              </Row>
              {sessionCount > 0 && (
                <ul aria-label="Saved sessions" className="tabular mx-4 mb-3.5 max-h-40 space-y-1 overflow-y-auto rounded-lg bg-fill px-3 py-2 text-[13px] text-muted">
                  {sessions.data!.sessions.map((s) => (
                    <li key={s.id} className="flex flex-wrap justify-between gap-x-4">
                      <span>{s.createdAt ? `Started ${formatDate(s.createdAt, true)}` : "Start time unknown"}</span>
                      {s.expiresAt && <span>Expires {formatDate(s.expiresAt, true)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Card>

        <Card flush title="Access" description={isSelf ? "You cannot ban, demote or delete your own account." : undefined}>
          <div className="inset-rows">
            <Row
              label="Role"
              hint={isAdmin ? "Admin. Can sign in to this panel and has admin rights in LibreChat." : `${roleLabel(u.role)}. Cannot sign in to this panel.`}
            >
              <Button onClick={() => open("role")} disabled={isSelf}>
                {isAdmin ? "Remove admin role" : "Make admin"}
              </Button>
            </Row>
            <Row label="Ban" hint={banned ? `Banned ${banEnds}.` : "Blocks them from LibreChat and ends their sessions. Their data is kept."}>
              {banned ? (
                <Button onClick={() => open("unban")} disabled={isSelf}>
                  Lift ban
                </Button>
              ) : (
                <Button variant="destructive" onClick={() => open("ban")} disabled={isSelf}>
                  Ban user
                </Button>
              )}
            </Row>
            <Row label="Delete user" hint="Removes the account and their conversations from the database. This cannot be undone.">
              <Button variant="destructive" onClick={() => open("delete", () => router.push("/users"))} disabled={isSelf}>
                Delete user
              </Button>
            </Row>
          </div>
        </Card>
      </div>
    </div>
  );
}
