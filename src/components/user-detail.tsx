"use client";

import { ArrowLeft, Ban, DollarSign, KeyRound, LogOut, MessagesSquare, Pencil, ShieldCheck, ShieldOff, Smartphone, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { formatDate, useApi } from "@/lib/client";
import { formatCompact, formatCredits } from "@/lib/money";
import { useMe } from "./shell";
import { Badge, Button, Card, Notice, Spinner, Table, Td, Th } from "./ui";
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

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular">{value}</p>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

function txLabel(t: Transactions["transactions"][number]) {
  if (t.tokenType === "credits") {
    return t.context === "admin" ? "Admin adjustment" : t.context === "autoRefill" ? "Auto-refill" : "Credits";
  }
  return t.tokenType === "prompt" ? "Input" : t.tokenType === "completion" ? "Output" : t.tokenType;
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
      <Notice tone="danger" title="Could not load this user" action={<Link href="/users" className="text-sm underline">Back to users</Link>}>
        {user.error}
      </Notice>
    );
  }
  if (!user.data) return <Spinner />;

  const u = user.data;
  const isSelf = u.id === me?.id;
  const open = (type: UserActionType, onDone?: () => void) => actions.open({ type, user: u, onDone });
  const banned = u.ban?.active;

  return (
    <div className="space-y-5">
      <div>
        <Link href="/users" className="inline-flex items-center gap-1 text-xs text-muted hover:text-text">
          <ArrowLeft className="size-3.5" aria-hidden /> All users
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight">
              {u.name || u.username || u.email} {isSelf && <span className="text-sm font-normal text-muted">(you)</span>}
            </h1>
            <p className="truncate text-sm text-muted">{u.email}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone={u.role === "ADMIN" ? "accent" : "neutral"}>{u.role}</Badge>
              <Badge>{u.provider}</Badge>
              {u.twoFactorEnabled && <Badge tone="ok">2FA on</Badge>}
              {!u.emailVerified && <Badge tone="warn">Email unverified</Badge>}
              {banned && (
                <Badge tone="danger">
                  <Ban className="size-3" aria-hidden />
                  Banned {u.ban?.expiresAt ? `until ${formatDate(new Date(u.ban.expiresAt).toISOString(), true)}` : "until lifted"}
                </Badge>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => open("profile")}>
              <Pencil className="size-4" aria-hidden /> Edit profile
            </Button>
            <Button variant="primary" onClick={() => open("balance")}>
              <DollarSign className="size-4" aria-hidden /> Change balance
            </Button>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Profile">
          <dl className="divide-y divide-border">
            <Row label="Name">{u.name || "—"}</Row>
            <Row label="Username">{u.username || "—"}</Row>
            <Row label="Email">{u.email}</Row>
            <Row label="Email verified">{u.emailVerified ? "Yes" : "No"}</Row>
            <Row label="Signs in with">{u.provider}</Row>
            <Row label="Created">{formatDate(u.createdAt, true)}</Row>
            <Row label="User id"><span className="font-mono text-xs">{u.id}</span></Row>
          </dl>
        </Card>

        <Card
          title="Last 30 days"
          actions={
            <Link href={`/chats?user=${u.id}`} className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-medium hover:bg-surface-2">
              <MessagesSquare className="size-3.5" aria-hidden /> View chats
            </Link>
          }
        >
          {usage.error && <p className="text-sm text-danger">{usage.error}</p>}
          {!usage.data && !usage.error && <Spinner />}
          {usage.data && (
            <>
              <div className="grid grid-cols-3 gap-4">
                <Stat label="Spend" value={formatCredits(usage.data.totals.spendCredits)} />
                <Stat label="Tokens in" value={formatCompact(usage.data.totals.promptTokens)} />
                <Stat label="Tokens out" value={formatCompact(usage.data.totals.completionTokens)} />
              </div>
              {usage.data.byModel.length > 0 ? (
                <ul className="mt-4 space-y-1 text-sm">
                  {usage.data.byModel.slice(0, 5).map((m) => (
                    <li key={m.model} className="flex justify-between gap-3">
                      <span className="truncate font-mono text-xs">{m.model}</span>
                      <span className="tabular text-muted">{formatCredits(m.spendCredits)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-sm text-muted">No usage in this period.</p>
              )}
            </>
          )}
        </Card>
      </div>

      <Card
        flush
        title="Balance and history"
        description={
          balance.data
            ? balance.data.exists
              ? `Current balance ${formatCredits(balance.data.tokenCredits)}${
                  balance.data.autoRefillEnabled && balance.data.refillAmount
                    ? `. Auto-refill adds ${formatCredits(balance.data.refillAmount)} every ${balance.data.refillIntervalValue} ${balance.data.refillIntervalUnit}`
                    : ""
                }`
              : "No balance record yet. Changing the balance creates one."
            : undefined
        }
        actions={<Button size="sm" onClick={() => open("balance")}>Add, subtract or set</Button>}
      >
        {tx.error && <div className="p-4"><Notice tone="danger" title="Could not load history">{tx.error}</Notice></div>}
        {!tx.data && !tx.error && <Spinner />}
        {tx.data && !tx.data.transactions.length && <p className="p-4 text-sm text-muted">No transactions yet.</p>}
        {tx.data && tx.data.transactions.length > 0 && (
          <Table head={<><Th>When</Th><Th>Type</Th><Th>Model</Th><Th align="right">Tokens</Th><Th align="right">Amount</Th></>}>
            {tx.data.transactions.map((t) => {
              const credit = t.tokenType === "credits";
              const positive = t.tokenValue > 0;
              return (
                <tr key={t.id} className={tx.loading ? "opacity-60" : ""}>
                  <Td className="text-xs whitespace-nowrap text-muted">{formatDate(t.createdAt, true)}</Td>
                  <Td>{txLabel(t)}</Td>
                  <Td className="font-mono text-xs">{t.model ?? "—"}</Td>
                  <Td align="right">{credit ? "—" : formatCompact(Math.abs(t.rawAmount))}</Td>
                  <Td align="right" className={positive ? "text-ok" : ""}>
                    {positive ? "+" : t.tokenValue < 0 ? "−" : ""}
                    {formatCredits(Math.abs(t.tokenValue))}
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
        {tx.data && tx.data.total > TX_PAGE && (
          <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted">
            <span>
              {txSkip + 1}–{Math.min(txSkip + TX_PAGE, tx.data.total)} of {tx.data.total}
            </span>
            <div className="flex gap-2">
              <Button size="sm" disabled={txSkip === 0} onClick={() => setTxSkip(Math.max(0, txSkip - TX_PAGE))}>Newer</Button>
              <Button size="sm" disabled={txSkip + TX_PAGE >= tx.data.total} onClick={() => setTxSkip(txSkip + TX_PAGE)}>Older</Button>
            </div>
          </div>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Sign-in and sessions"
          description={
            sessions.data
              ? `${sessions.data.sessions.length} saved session${sessions.data.sessions.length === 1 ? "" : "s"}`
              : undefined
          }
        >
          {sessions.data && sessions.data.sessions.length > 0 && (
            <ul className="mb-4 max-h-40 space-y-1 overflow-y-auto text-xs text-muted">
              {sessions.data.sessions.map((s) => (
                <li key={s.id} className="flex justify-between gap-3">
                  <span>Started {formatDate(s.createdAt, true)}</span>
                  <span>expires {formatDate(s.expiresAt, true)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => open("password")}>
              <KeyRound className="size-4" aria-hidden /> Reset password
            </Button>
            <Button onClick={() => open("signout")} disabled={!sessions.data?.sessions.length}>
              <LogOut className="size-4" aria-hidden /> Sign out everywhere
            </Button>
            <Button onClick={() => open("reset2fa")} disabled={!u.twoFactorEnabled} title={u.twoFactorEnabled ? undefined : "Two-factor sign-in is not turned on for this account"}>
              <Smartphone className="size-4" aria-hidden /> Turn off 2FA
            </Button>
          </div>
        </Card>

        <Card title="Access" description={isSelf ? "You cannot ban, demote or delete your own account." : undefined}>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => open("role")} disabled={isSelf}>
              {u.role === "ADMIN" ? <ShieldOff className="size-4" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
              {u.role === "ADMIN" ? "Remove admin role" : "Make admin"}
            </Button>
            {banned ? (
              <Button onClick={() => open("unban")} disabled={isSelf}>
                <Undo2 className="size-4" aria-hidden /> Lift ban
              </Button>
            ) : (
              <Button onClick={() => open("ban")} disabled={isSelf}>
                <Ban className="size-4" aria-hidden /> Ban
              </Button>
            )}
            <Button variant="danger" onClick={() => open("delete", () => router.push("/users"))} disabled={isSelf}>
              <Trash2 className="size-4" aria-hidden /> Delete user
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
