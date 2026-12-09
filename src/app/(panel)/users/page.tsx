"use client";

import { Ban, DollarSign, KeyRound, Plus, ShieldCheck, ShieldOff, Trash2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, ConfirmDialog, Field, Input, Notice, PageHeader, Select, Spinner, Table, Td, Th } from "@/components/ui";
import { api, formatDate, useApi } from "@/lib/client";
import { creditsToUsd, formatCredits, formatUsd } from "@/lib/money";

type User = {
  id: string;
  name: string;
  username: string;
  email: string;
  emailVerified: boolean;
  provider: string;
  role: string;
  twoFactorEnabled: boolean;
  createdAt: string | null;
  tokenCredits: number | null;
  ban: { active: boolean; expiresAt: number | null } | null;
};

type UserList = {
  users: User[];
  total: number;
  limit: number;
  skip: number;
  balanceEnabled: boolean | null;
  startBalance: number | null;
};

type Dialog =
  | { type: "create" }
  | { type: "balance" | "password" | "role" | "ban" | "unban" | "delete"; user: User }
  | null;

const PAGE_SIZE = 50;

function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Password" hint="8 to 128 characters. Shown in plain text so you can pass it on; it is stored only as a bcrypt hash.">
      {(id) => (
        <div className="flex gap-2">
          <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} className="font-mono" />
          <Button onClick={() => onChange(randomPassword())}>Generate</Button>
        </div>
      )}
    </Field>
  );
}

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

export default function UsersPage() {
  const me = useMe();
  const toast = useToast();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);

  // Form state shared by the dialogs; reset whenever one opens.
  const [form, setForm] = useState({ email: "", name: "", username: "", password: "", usd: "", hours: "24", confirmEmail: "", deleteTransactions: false });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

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

  const open = (next: Dialog) => {
    setForm({
      email: "",
      name: "",
      username: "",
      password: "",
      usd: next && "user" in next && next.user.tokenCredits !== null ? String(creditsToUsd(next.user.tokenCredits)) : "",
      hours: "24",
      confirmEmail: "",
      deleteTransactions: false,
    });
    setDialog(next);
  };
  const close = () => setDialog(null);
  const done = (message: string) => {
    toast(message);
    reload();
  };

  const target = dialog && "user" in dialog ? dialog.user : null;
  const usd = Number(form.usd);
  const usdValid = form.usd.trim() !== "" && Number.isFinite(usd) && usd >= 0;
  const passwordValid = form.password.length >= 8 && form.password.length <= 128;

  return (
    <>
      <PageHeader
        title="Users"
        description="LibreChat accounts, their balances and access."
        actions={
          <Button variant="primary" onClick={() => open({ type: "create" })}>
            <Plus className="size-4" aria-hidden /> New user
          </Button>
        }
      />

      {data?.balanceEnabled === false && (
        <div className="mb-4">
          <Notice tone="warn" title="Balances are not enforced">
            Set <code className="font-mono">balance.enabled: true</code> in librechat.yaml for the balances below to limit usage.
          </Notice>
        </div>
      )}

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
        {error && <div className="p-4"><Notice tone="danger" title="Could not load users">{error}</Notice></div>}
        {loading && !data && <Spinner />}
        {data && (
          <Table
            head={
              <>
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
                <tr key={u.id} className={loading ? "opacity-60" : ""}>
                  <Td>
                    <div className="font-medium">
                      {u.name || u.username || "(no name)"} {isSelf && <span className="text-xs font-normal text-muted">(you)</span>}
                    </div>
                    <div className="text-xs text-muted">{u.email}</div>
                    {u.ban?.active && (
                      <div className="mt-1">
                        <Badge tone="danger">
                          <Ban className="size-3" aria-hidden />
                          Banned {u.ban.expiresAt ? `until ${formatDate(new Date(u.ban.expiresAt).toISOString(), true)}` : "until lifted"}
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
                      <IconButton label={`Set balance for ${u.email}`} onClick={() => open({ type: "balance", user: u })}>
                        <DollarSign className="size-4" />
                      </IconButton>
                      <IconButton label={`Reset password for ${u.email}`} onClick={() => open({ type: "password", user: u })}>
                        <KeyRound className="size-4" />
                      </IconButton>
                      {!isSelf && (
                        <>
                          <IconButton
                            label={u.role === "ADMIN" ? `Remove admin role from ${u.email}` : `Make ${u.email} an admin`}
                            onClick={() => open({ type: "role", user: u })}
                          >
                            {u.role === "ADMIN" ? <ShieldOff className="size-4" /> : <ShieldCheck className="size-4" />}
                          </IconButton>
                          {u.ban?.active ? (
                            <IconButton label={`Lift ban on ${u.email}`} onClick={() => open({ type: "unban", user: u })}>
                              <Undo2 className="size-4" />
                            </IconButton>
                          ) : (
                            <IconButton label={`Ban ${u.email}`} danger onClick={() => open({ type: "ban", user: u })}>
                              <Ban className="size-4" />
                            </IconButton>
                          )}
                          <IconButton label={`Delete ${u.email}`} danger onClick={() => open({ type: "delete", user: u })}>
                            <Trash2 className="size-4" />
                          </IconButton>
                        </>
                      )}
                    </div>
                  </Td>
                </tr>
              );
            })}
            {!data.users.length && (
              <tr>
                <Td className="text-muted">{search ? `No users match "${search}".` : "No users yet."}</Td>
                <Td /><Td /><Td /><Td /><Td />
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

      {/* Create */}
      <ConfirmDialog
        open={dialog?.type === "create"}
        onClose={close}
        title="New user"
        confirmLabel="Create user"
        disabled={!form.email.includes("@") || !passwordValid}
        onConfirm={async () => {
          const created = await api<{ email: string; balanceCreated: boolean }>("/api/users", {
            method: "POST",
            body: { email: form.email, name: form.name || undefined, username: form.username || undefined, password: form.password },
          });
          done(`Created ${created.email}${created.balanceCreated ? " with a starting balance" : ""}`);
        }}
      >
        <Field label="Email">{(id) => <Input id={id} type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} autoComplete="off" />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name (optional)">{(id) => <Input id={id} value={form.name} onChange={(e) => set({ name: e.target.value })} autoComplete="off" />}</Field>
          <Field label="Username (optional)">{(id) => <Input id={id} value={form.username} onChange={(e) => set({ username: e.target.value })} autoComplete="off" />}</Field>
        </div>
        <PasswordField value={form.password} onChange={(password) => set({ password })} />
        <p className="text-xs text-muted">
          Created as a local account with role USER and a verified email.{" "}
          {data?.balanceEnabled
            ? `Starts with ${formatCredits(data.startBalance ?? 0)}, the startBalance from librechat.yaml.`
            : "No balance record is created because balances are off."}
        </p>
      </ConfirmDialog>

      {/* Balance */}
      <ConfirmDialog
        open={dialog?.type === "balance"}
        onClose={close}
        title="Set balance"
        confirmLabel={usdValid ? `Set to ${formatUsd(usd)}` : "Set balance"}
        disabled={!usdValid}
        onConfirm={async () => {
          await api(`/api/users/${target!.id}/balance`, { method: "PUT", body: { usd } });
          done(`Balance of ${target!.email} set to ${formatUsd(usd)}`);
        }}
      >
        <p>
          <span className="font-medium">{target?.email}</span> currently has{" "}
          {target?.tokenCredits == null ? "no balance record" : formatCredits(target.tokenCredits)}.
        </p>
        <Field label="New balance (USD)" hint="Replaces the current balance; it does not add to it.">
          {(id) => <Input id={id} type="number" min={0} step="0.01" inputMode="decimal" value={form.usd} onChange={(e) => set({ usd: e.target.value })} />}
        </Field>
      </ConfirmDialog>

      {/* Password */}
      <ConfirmDialog
        open={dialog?.type === "password"}
        onClose={close}
        title="Reset password"
        confirmLabel="Reset password"
        disabled={!passwordValid}
        onConfirm={async () => {
          await api(`/api/users/${target!.id}`, { method: "PATCH", body: { action: "password", password: form.password } });
          done(`Password reset for ${target!.email}`);
        }}
      >
        <p>
          Sets a new password for <span className="font-medium">{target?.email}</span> and signs them out everywhere by deleting their sessions and passkeys.
        </p>
        <PasswordField value={form.password} onChange={(password) => set({ password })} />
        <p className="text-xs text-muted">LibreChat caches accounts briefly, so the old password may keep working for a few minutes.</p>
        {target?.id === me?.id && <p className="text-xs text-warn">This is your own account: you will be signed out of this panel too.</p>}
        {target && target.provider !== "local" && (
          <p className="text-xs text-warn">This account signs in with {target.provider}; a password only matters if email login is also allowed.</p>
        )}
      </ConfirmDialog>

      {/* Role */}
      <ConfirmDialog
        open={dialog?.type === "role"}
        onClose={close}
        title={target?.role === "ADMIN" ? "Remove admin role?" : "Make admin?"}
        confirmLabel={target?.role === "ADMIN" ? "Change to USER" : "Change to ADMIN"}
        danger={target?.role !== "ADMIN"}
        onConfirm={async () => {
          const role = target!.role === "ADMIN" ? "USER" : "ADMIN";
          await api(`/api/users/${target!.id}`, { method: "PATCH", body: { action: "role", role } });
          done(`${target!.email} is now ${role}`);
        }}
      >
        {target?.role === "ADMIN" ? (
          <p><span className="font-medium">{target.email}</span> loses access to this panel and to admin features in LibreChat.</p>
        ) : (
          <p><span className="font-medium">{target?.email}</span> gets full admin rights in LibreChat and can sign in to this panel, including user deletion and redeploys.</p>
        )}
      </ConfirmDialog>

      {/* Ban */}
      <ConfirmDialog
        open={dialog?.type === "ban"}
        onClose={close}
        title="Ban user"
        confirmLabel="Ban user"
        danger
        onConfirm={async () => {
          const hours = form.hours === "forever" ? null : Number(form.hours);
          await api(`/api/users/${target!.id}`, { method: "PATCH", body: { action: "ban", hours } });
          done(`Banned ${target!.email}`);
        }}
      >
        <p>
          Blocks <span className="font-medium">{target?.email}</span> from LibreChat and ends their sessions. Their data is kept and the ban can be lifted at any time.
        </p>
        <Field label="Duration">
          {(id) => (
            <Select id={id} value={form.hours} onChange={(e) => set({ hours: e.target.value })}>
              <option value="1">1 hour</option>
              <option value="24">24 hours</option>
              <option value="168">7 days</option>
              <option value="720">30 days</option>
              <option value="forever">Until lifted</option>
            </Select>
          )}
        </Field>
        <p className="text-xs text-muted">
          LibreChat only enforces bans while <code className="font-mono">BAN_VIOLATIONS=true</code> is set on its service (see Sign-in settings).
        </p>
      </ConfirmDialog>

      {/* Unban */}
      <ConfirmDialog
        open={dialog?.type === "unban"}
        onClose={close}
        title="Lift ban?"
        confirmLabel="Lift ban"
        onConfirm={async () => {
          await api(`/api/users/${target!.id}`, { method: "PATCH", body: { action: "unban" } });
          done(`Ban lifted for ${target!.email}`);
        }}
      >
        <p><span className="font-medium">{target?.email}</span> can sign in to LibreChat again right away.</p>
      </ConfirmDialog>

      {/* Delete */}
      <ConfirmDialog
        open={dialog?.type === "delete"}
        onClose={close}
        title="Delete user permanently"
        confirmLabel="Delete user"
        danger
        disabled={form.confirmEmail.trim().toLowerCase() !== target?.email}
        onConfirm={async () => {
          const result = await api<{ deleted: Record<string, number> }>(`/api/users/${target!.id}`, {
            method: "DELETE",
            body: { confirmEmail: form.confirmEmail, deleteTransactions: form.deleteTransactions },
          });
          const count = Object.values(result.deleted).reduce((a, b) => a + b, 0);
          done(`Deleted ${target!.email} and ${count} related records`);
        }}
      >
        <p>
          Removes <span className="font-medium">{target?.email}</span> and their conversations, messages, presets, agents, prompts, shared links, keys and sessions from the database. This cannot be undone.
        </p>
        <p className="rounded-md border border-warn/50 px-3 py-2 text-xs text-warn">
          Uploaded file contents on disk or S3 and RAG embeddings are not removed; only LibreChat&apos;s own <code className="font-mono">npm run delete-user</code> cleans those. If you only need to block access, ban the user instead.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.deleteTransactions} onChange={(e) => set({ deleteTransactions: e.target.checked })} />
          Also delete their usage history (removes them from usage stats)
        </label>
        <Field label={`Type ${target?.email ?? ""} to confirm`}>
          {(id) => <Input id={id} value={form.confirmEmail} onChange={(e) => set({ confirmEmail: e.target.value })} autoComplete="off" spellCheck={false} />}
        </Field>
      </ConfirmDialog>
    </>
  );
}
