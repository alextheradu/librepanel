"use client";

import { Ban, DollarSign, KeyRound, LogOut, Plus, Undo2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, ConfirmDialog, Field, Input, Notice, PageHeader, Select, Spinner, Table, Td, Th } from "@/components/ui";
import { useUserActions, type ActionUser } from "@/components/user-actions";
import { api, formatDate, useApi } from "@/lib/client";
import { formatCredits, formatUsd } from "@/lib/money";

type User = ActionUser & { createdAt: string | null };

type UserList = {
  users: User[];
  total: number;
  limit: number;
  skip: number;
  balanceEnabled: boolean | null;
  startBalance: number | null;
};

type BanEntry = {
  key: string;
  kind: "user" | "ip";
  userId: string | null;
  email: string | null;
  name: string | null;
  expiresAt: number | null;
  source: string | null;
};

type BulkAction = "ban" | "unban" | "signout" | "adjustBalance";

const PAGE_SIZE = 50;

const BULK_LABEL: Record<BulkAction, string> = {
  adjustBalance: "Add balance",
  ban: "Ban",
  unban: "Lift bans",
  signout: "Sign out",
};

function IconButton({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`rounded p-1.5 text-muted hover:bg-surface-2 ${danger ? "hover:text-danger" : "hover:text-text"}`}
    >
      {children}
    </button>
  );
}

function banUntil(expiresAt: number | null) {
  return expiresAt ? `until ${formatDate(new Date(expiresAt).toISOString(), true)}` : "until lifted";
}

function BansCard() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<{ bans: BanEntry[] }>("/api/bans");
  const [lifting, setLifting] = useState<BanEntry | null>(null);

  return (
    <Card
      flush
      title="Active bans"
      description="Bans set here and the ones LibreChat sets by itself for abuse, including IP addresses."
    >
      {error && <div className="p-4"><Notice tone="danger" title="Could not load bans">{error}</Notice></div>}
      {loading && !data && <Spinner />}
      {data && !data.bans.length && <p className="p-4 text-sm text-muted">Nobody is banned.</p>}
      {data && data.bans.length > 0 && (
        <Table head={<><Th>Who</Th><Th>Set by</Th><Th>Ends</Th><Th align="right">Action</Th></>}>
          {data.bans.map((b) => (
            <tr key={b.key}>
              <Td>
                {b.userId && b.email ? (
                  <Link href={`/users/${b.userId}`} className="font-medium hover:underline">{b.name || b.email}</Link>
                ) : (
                  <span className="font-mono text-xs">{b.key}</span>
                )}
                <div className="text-xs text-muted">{b.email ?? (b.kind === "ip" ? "IP address" : "Account no longer exists")}</div>
              </Td>
              <Td className="text-xs text-muted">{b.source === "librepanel" ? "This panel" : `LibreChat (${b.source ?? "violation"})`}</Td>
              <Td className="text-xs whitespace-nowrap text-muted">{banUntil(b.expiresAt)}</Td>
              <Td align="right">
                <Button size="sm" onClick={() => setLifting(b)}>
                  <Undo2 className="size-3.5" aria-hidden /> Lift
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <ConfirmDialog
        open={lifting !== null}
        onClose={() => setLifting(null)}
        title="Lift ban?"
        confirmLabel="Lift ban"
        onConfirm={async () => {
          await api("/api/bans", { method: "DELETE", body: { key: lifting!.key } });
          toast("Ban lifted");
          reload();
        }}
      >
        <p>
          <span className="font-medium">{lifting?.email ?? lifting?.key}</span> can use LibreChat again right away.
        </p>
      </ConfirmDialog>
    </Card>
  );
}

export default function UsersPage() {
  const me = useMe();
  const toast = useToast();
  const actions = useUserActions();
  const [tab, setTab] = useState<"users" | "bans">("users");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<BulkAction | null>(null);
  const [bulkUsd, setBulkUsd] = useState("");
  const [bulkHours, setBulkHours] = useState("24");

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setSkip(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const { data, error, loading, reload } = useApi<UserList>(
    `/api/users?limit=${PAGE_SIZE}&skip=${skip}${search ? `&search=${encodeURIComponent(search)}` : ""}`,
  );

  const pageIds = data?.users.map((u) => u.id) ?? [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const togglePage = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) {
        if (allOnPage) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const bulkAmount = Number(bulkUsd);
  const bulkAmountValid = bulkUsd.trim() !== "" && Number.isFinite(bulkAmount) && bulkAmount !== 0;

  return (
    <>
      <PageHeader
        title="Users"
        description="LibreChat accounts, their balances and access. Click a user for everything about them."
        actions={
          <Button variant="primary" onClick={() => actions.open({ type: "create" })}>
            <Plus className="size-4" aria-hidden /> New user
          </Button>
        }
      />

      <div className="mb-4 flex gap-1 border-b border-border" role="tablist">
        {(["users", "bans"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? "border-accent font-medium" : "border-transparent text-muted hover:text-text"}`}
          >
            {t === "users" ? "All users" : "Bans"}
          </button>
        ))}
      </div>

      {tab === "bans" && <BansCard />}

      {tab === "users" && data?.balanceEnabled === false && (
        <div className="mb-4">
          <Notice tone="warn" title="Balances are not enforced" action={<Link href="/settings" className="text-sm underline">Open settings</Link>}>
            Turn on balance in Settings for the balances below to limit usage.
          </Notice>
        </div>
      )}

      {tab === "users" && (
        <Card
          flush
          title={data ? `${data.total} user${data.total === 1 ? "" : "s"}` : "Users"}
          actions={
            <div className="w-72 max-w-full">
              <Input
                type="search"
                placeholder="Search email, name, username"
                aria-label="Search users"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
          }
        >
          {selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-2 px-4 py-2 text-sm">
              <span className="font-medium">{selected.size} selected</span>
              {(Object.keys(BULK_LABEL) as BulkAction[]).map((a) => (
                <Button key={a} size="sm" onClick={() => setBulk(a)}>{BULK_LABEL[a]}</Button>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            </div>
          )}
          {error && <div className="p-4"><Notice tone="danger" title="Could not load users">{error}</Notice></div>}
          {loading && !data && <Spinner />}
          {data && (
            <Table
              head={
                <>
                  <th scope="col" className="w-10 px-4 py-2 text-left">
                    <input type="checkbox" aria-label="Select all users on this page" checked={allOnPage} onChange={togglePage} />
                  </th>
                  <Th>User</Th>
                  <Th>Role</Th>
                  <Th>Sign-in</Th>
                  <Th align="right">Balance</Th>
                  <Th>Created</Th>
                  <Th align="right">Actions</Th>
                </>
              }
            >
              {data.users.map((u) => {
                const isSelf = u.id === me?.id;
                return (
                  <tr key={u.id} className={`${loading ? "opacity-60" : ""} ${selected.has(u.id) ? "bg-surface-2/60" : ""}`}>
                    <td className="w-10 px-4 py-2.5">
                      <input type="checkbox" aria-label={`Select ${u.email}`} checked={selected.has(u.id)} onChange={() => toggle(u.id)} />
                    </td>
                    <Td>
                      <Link href={`/users/${u.id}`} className="font-medium hover:underline">
                        {u.name || u.username || "(no name)"}
                      </Link>{" "}
                      {isSelf && <span className="text-xs text-muted">(you)</span>}
                      <div className="text-xs text-muted">{u.email}</div>
                      {u.ban?.active && (
                        <div className="mt-1">
                          <Badge tone="danger">
                            <Ban className="size-3" aria-hidden />
                            Banned {banUntil(u.ban.expiresAt)}
                          </Badge>
                        </div>
                      )}
                    </Td>
                    <Td>
                      <Badge tone={u.role === "ADMIN" ? "accent" : "neutral"}>{u.role}</Badge>
                    </Td>
                    <Td className="text-xs text-muted">
                      {u.provider}
                      {u.twoFactorEnabled ? " · 2FA" : ""}
                      {!u.emailVerified ? " · unverified" : ""}
                    </Td>
                    <Td align="right">{u.tokenCredits === null ? <span className="text-muted">none</span> : formatCredits(u.tokenCredits)}</Td>
                    <Td className="text-xs whitespace-nowrap text-muted">{formatDate(u.createdAt)}</Td>
                    <Td align="right">
                      <div className="flex justify-end">
                        <IconButton label={`Change balance of ${u.email}`} onClick={() => actions.open({ type: "balance", user: u })}>
                          <DollarSign className="size-4" />
                        </IconButton>
                        <IconButton label={`Reset password for ${u.email}`} onClick={() => actions.open({ type: "password", user: u })}>
                          <KeyRound className="size-4" />
                        </IconButton>
                        <IconButton label={`Sign ${u.email} out everywhere`} onClick={() => actions.open({ type: "signout", user: u })}>
                          <LogOut className="size-4" />
                        </IconButton>
                        {!isSelf &&
                          (u.ban?.active ? (
                            <IconButton label={`Lift ban on ${u.email}`} onClick={() => actions.open({ type: "unban", user: u })}>
                              <Undo2 className="size-4" />
                            </IconButton>
                          ) : (
                            <IconButton label={`Ban ${u.email}`} danger onClick={() => actions.open({ type: "ban", user: u })}>
                              <Ban className="size-4" />
                            </IconButton>
                          ))}
                      </div>
                    </Td>
                  </tr>
                );
              })}
              {!data.users.length && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-sm text-muted">
                    {search ? `No users match "${search}".` : "No users yet."}
                  </td>
                </tr>
              )}
            </Table>
          )}
          {data && data.total > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted">
              <span>
                {skip + 1}–{Math.min(skip + PAGE_SIZE, data.total)} of {data.total}
              </span>
              <div className="flex gap-2">
                <Button size="sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>Previous</Button>
                <Button size="sm" disabled={skip + PAGE_SIZE >= data.total} onClick={() => setSkip(skip + PAGE_SIZE)}>Next</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={bulk !== null}
        onClose={() => setBulk(null)}
        title={bulk ? `${BULK_LABEL[bulk]}: ${selected.size} user${selected.size === 1 ? "" : "s"}` : ""}
        confirmLabel={
          bulk === "adjustBalance" && bulkAmountValid
            ? `${bulkAmount > 0 ? "Add" : "Subtract"} ${formatUsd(Math.abs(bulkAmount))} each`
            : bulk
              ? BULK_LABEL[bulk]
              : ""
        }
        danger={bulk === "ban"}
        disabled={bulk === "adjustBalance" && !bulkAmountValid}
        onConfirm={async () => {
          const ids = [...selected];
          const body =
            bulk === "adjustBalance"
              ? { action: bulk, ids, deltaUsd: bulkAmount }
              : bulk === "ban"
                ? { action: bulk, ids, hours: bulkHours === "forever" ? null : Number(bulkHours) }
                : { action: bulk, ids };
          const result = await api<{ ok: number; failed: Array<{ id: string; error: string }> }>("/api/users/bulk", { method: "POST", body });
          if (result.failed.length) {
            toast(`${result.ok} done, ${result.failed.length} skipped: ${result.failed[0].error}`, result.ok ? "info" : "error");
          } else {
            toast(`Done for ${result.ok} user${result.ok === 1 ? "" : "s"}`);
          }
          setSelected(new Set());
          reload();
        }}
      >
        {bulk === "adjustBalance" && (
          <>
            <Field label="Amount per user (USD)" hint="A negative amount subtracts. Each change is recorded in that user's transaction history.">
              {(id) => <Input id={id} type="number" step="0.01" inputMode="decimal" value={bulkUsd} onChange={(e) => setBulkUsd(e.target.value)} />}
            </Field>
            {bulkAmountValid && (
              <p className="text-muted">Total: {formatUsd(Math.abs(bulkAmount) * selected.size)} across {selected.size} users.</p>
            )}
          </>
        )}
        {bulk === "ban" && (
          <>
            <p>Blocks the selected users from LibreChat and ends their sessions. Your own account is skipped.</p>
            <Field label="Duration">
              {(id) => (
                <Select id={id} value={bulkHours} onChange={(e) => setBulkHours(e.target.value)}>
                  <option value="1">1 hour</option>
                  <option value="24">24 hours</option>
                  <option value="168">7 days</option>
                  <option value="720">30 days</option>
                  <option value="forever">Until lifted</option>
                </Select>
              )}
            </Field>
          </>
        )}
        {bulk === "unban" && <p>The selected users can sign in to LibreChat again right away.</p>}
        {bulk === "signout" && <p>Deletes every saved session of the selected users. Open browsers keep working for up to about 15 minutes.</p>}
      </ConfirmDialog>
    </>
  );
}
