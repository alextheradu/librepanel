"use client";

import { Copy, TriangleAlert } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { api, notifyDataChanged, useApi } from "@/lib/client";
import { creditsToUsd, formatCredits, formatUsd } from "@/lib/money";
import { SIGN_IN_PROVIDERS, providerLabel } from "@/lib/providers";
import { Toggle } from "./settings-shared";
import { useMe } from "./shell";
import { useToast } from "./toast";
import { Button, ConfirmDialog, Field, IconButton, Input, Segmented, Select } from "./ui";

/** The user fields every action dialog needs; list rows and the detail page both provide them. */
export type ActionUser = {
  id: string;
  name: string;
  username: string;
  email: string;
  emailVerified: boolean;
  provider: string;
  role: string;
  twoFactorEnabled: boolean;
  tokenCredits: number | null;
  ban: { active: boolean; expiresAt: number | null } | null;
};

export type UserActionType =
  | "balance"
  | "password"
  | "role"
  | "ban"
  | "unban"
  | "delete"
  | "profile"
  | "signout"
  | "reset2fa";

export type UserAction = ({ type: "create" } | { type: UserActionType; user: ActionUser }) & {
  /** Runs after the action succeeded, e.g. to leave the page of a deleted user. */
  onDone?: () => void;
};

type Ctx = { open: (action: UserAction) => void };

const UserActionsContext = createContext<Ctx>({ open: () => {} });

/**
 * Opens a user action dialog from anywhere: the users table, a user's page,
 * the command palette or the overview. Every dialog states what will happen
 * and nothing is written until it is confirmed.
 */
export function useUserActions() {
  return useContext(UserActionsContext);
}

export function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The password stays visible and editable; the copy button sits inside its block. */
function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast("Password copied");
    } catch {
      toast("Could not copy. Select the password and copy it yourself.", "error");
    }
  };
  return (
    <Field label="Password" hint="8 to 128 characters. Shown in plain text so you can pass it on. Stored only as a bcrypt hash.">
      {(id) => (
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Input
              id={id}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="pr-9 font-mono pointer-coarse:pr-11"
            />
            <IconButton label="Copy password" onClick={copy} disabled={!value} className="absolute top-0 right-0">
              <Copy aria-hidden />
            </IconButton>
          </div>
          <Button onClick={() => onChange(randomPassword())}>Generate</Button>
        </div>
      )}
    </Field>
  );
}

/** A consequence the admin should read before confirming. The icon carries the tone. */
function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex gap-2.5 rounded-lg bg-fill px-3 py-2.5 text-[13px]">
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warn" strokeWidth={2.25} />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function Footnote({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] text-muted">{children}</p>;
}

const BALANCE_MODES: ReadonlyArray<{ id: "add" | "subtract" | "set"; label: string }> = [
  { id: "add", label: "Add" },
  { id: "subtract", label: "Subtract" },
  { id: "set", label: "Set to" },
];

const EMPTY_FORM = {
  email: "",
  name: "",
  username: "",
  emailVerified: true,
  provider: "local",
  password: "",
  usd: "",
  balanceMode: "add" as "add" | "subtract" | "set",
  hours: "24",
  confirmEmail: "",
  deleteTransactions: false,
};

export function UserActionsProvider({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const toast = useToast();
  const [action, setAction] = useState<UserAction | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const open = useCallback((next: UserAction) => {
    const user = "user" in next ? next.user : null;
    setForm({
      ...EMPTY_FORM,
      email: next.type === "profile" && user ? user.email : "",
      name: next.type === "profile" && user ? user.name : "",
      username: next.type === "profile" && user ? user.username : "",
      emailVerified: user ? user.emailVerified : true,
      provider: user ? user.provider : "local",
    });
    setAction(next);
  }, []);
  const ctx = useMemo(() => ({ open }), [open]);

  // Only the "new user" dialog needs to know whether a starting balance will be created.
  const { data: balanceInfo } = useApi<{ balanceEnabled: boolean | null; startBalance: number | null }>(
    action?.type === "create" ? "/api/users?limit=1" : null,
  );

  const close = () => setAction(null);
  const done = (message: string) => {
    toast(message);
    notifyDataChanged();
    action?.onDone?.();
  };

  const type = action?.type ?? null;
  const target = action && "user" in action ? action.user : null;
  const isSelf = Boolean(target && target.id === me?.id);

  const usd = Number(form.usd);
  const usdValid = form.usd.trim() !== "" && Number.isFinite(usd) && (form.balanceMode === "set" ? usd >= 0 : usd > 0);
  const currentUsd = target?.tokenCredits == null ? 0 : creditsToUsd(target.tokenCredits);
  const resultingUsd =
    form.balanceMode === "set" ? usd : form.balanceMode === "add" ? currentUsd + usd : Math.max(0, currentUsd - usd);
  const passwordValid = form.password.length >= 8 && form.password.length <= 128;

  const patch = (body: Record<string, unknown>) => api(`/api/users/${target!.id}`, { method: "PATCH", body });

  return (
    <UserActionsContext.Provider value={ctx}>
      {children}

      <ConfirmDialog
        open={type === "create"}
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
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name (optional)">{(id) => <Input id={id} value={form.name} onChange={(e) => set({ name: e.target.value })} autoComplete="off" />}</Field>
          <Field label="Username (optional)">{(id) => <Input id={id} value={form.username} onChange={(e) => set({ username: e.target.value })} autoComplete="off" />}</Field>
        </div>
        <PasswordField value={form.password} onChange={(password) => set({ password })} />
        <Footnote>
          Created as a local account with role USER and a verified email.{" "}
          {balanceInfo?.balanceEnabled
            ? `Starts with ${formatCredits(balanceInfo.startBalance ?? 0)}, the startBalance from librechat.yaml.`
            : balanceInfo?.balanceEnabled === false
              ? "No balance record is created because balances are off."
              : ""}
        </Footnote>
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "balance"}
        onClose={close}
        title="Change balance"
        confirmLabel={
          !usdValid
            ? "Change balance"
            : form.balanceMode === "set"
              ? `Set to ${formatUsd(usd)}`
              : `${form.balanceMode === "add" ? "Add" : "Subtract"} ${formatUsd(usd)}`
        }
        disabled={!usdValid}
        onConfirm={async () => {
          if (form.balanceMode === "set") {
            await api(`/api/users/${target!.id}/balance`, { method: "PUT", body: { usd } });
          } else {
            await api(`/api/users/${target!.id}/balance`, {
              method: "POST",
              body: { deltaUsd: form.balanceMode === "add" ? usd : -usd },
            });
          }
          done(`Balance of ${target!.email} is now ${formatUsd(resultingUsd)}`);
        }}
      >
        <p>
          For <span className="font-medium break-words">{target?.email}</span>
        </p>
        <Segmented items={BALANCE_MODES} value={form.balanceMode} onChange={(balanceMode) => set({ balanceMode })} label="How to change the balance" />
        <Field label="Amount (USD)">
          {(id) => <Input id={id} type="number" min={0} step="0.01" inputMode="decimal" value={form.usd} onChange={(e) => set({ usd: e.target.value })} />}
        </Field>
        <dl className="space-y-1 rounded-lg bg-fill px-3 py-2.5 text-[13px]">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Current balance</dt>
            <dd className="tabular">{target?.tokenCredits == null ? "No balance record" : formatCredits(target.tokenCredits)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">New balance</dt>
            <dd className={usdValid ? "tabular font-medium" : "text-muted"} aria-live="polite">
              {usdValid ? formatUsd(resultingUsd) : "Enter an amount"}
            </dd>
          </div>
        </dl>
        <Footnote>
          {form.balanceMode === "set"
            ? "Replaces the balance without a history entry."
            : "Recorded in the user's transaction history as an admin adjustment. A balance cannot go below zero."}
        </Footnote>
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "password"}
        onClose={close}
        title="Reset password"
        confirmLabel="Reset password"
        disabled={!passwordValid}
        onConfirm={async () => {
          await patch({ action: "password", password: form.password });
          done(`Password reset for ${target!.email}`);
        }}
      >
        <p>
          Sets a new password for <span className="font-medium break-words">{target?.email}</span> and signs them out everywhere by deleting their sessions and passkeys.
        </p>
        <PasswordField value={form.password} onChange={(password) => set({ password })} />
        <Footnote>LibreChat caches accounts briefly, so the old password may keep working for a few minutes.</Footnote>
        {isSelf && <Warning>This is your own account. You will be signed out of this panel too.</Warning>}
        {target && target.provider !== "local" && (
          <Warning>This account signs in with {target.provider}. A password only matters if email login is also allowed.</Warning>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "role"}
        onClose={close}
        title={target?.role === "ADMIN" ? "Remove admin role?" : "Make admin?"}
        confirmLabel={target?.role === "ADMIN" ? "Change to USER" : "Change to ADMIN"}
        danger={target?.role !== "ADMIN"}
        onConfirm={async () => {
          const role = target!.role === "ADMIN" ? "USER" : "ADMIN";
          await patch({ action: "role", role });
          done(`${target!.email} is now ${role}`);
        }}
      >
        {target?.role === "ADMIN" ? (
          <p><span className="font-medium break-words">{target.email}</span> loses access to this panel and to admin features in LibreChat.</p>
        ) : (
          <p>
            <span className="font-medium break-words">{target?.email}</span> gets full admin rights in LibreChat and can sign in to this panel: user deletion, the database browser, stack secrets and redeploys.
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "ban"}
        onClose={close}
        title="Ban user"
        confirmLabel="Ban user"
        danger
        onConfirm={async () => {
          await patch({ action: "ban", hours: form.hours === "forever" ? null : Number(form.hours) });
          done(`Banned ${target!.email}`);
        }}
      >
        <p>
          Blocks <span className="font-medium break-words">{target?.email}</span> from LibreChat and ends their sessions. Their data is kept and the ban can be lifted at any time.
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
        <Footnote>
          LibreChat only enforces bans while <code className="rounded bg-fill px-1 py-0.5 text-xs whitespace-nowrap">BAN_VIOLATIONS=true</code> is set on its service (see Sign-in settings).
        </Footnote>
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "unban"}
        onClose={close}
        title="Lift ban?"
        confirmLabel="Lift ban"
        onConfirm={async () => {
          await patch({ action: "unban" });
          done(`Ban lifted for ${target!.email}`);
        }}
      >
        <p><span className="font-medium break-words">{target?.email}</span> can sign in to LibreChat again right away.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "profile"}
        onClose={close}
        title="Edit profile"
        confirmLabel="Save profile"
        disabled={!form.email.includes("@") || !form.name.trim()}
        onConfirm={async () => {
          const result = await patch({
            action: "profile",
            name: form.name,
            username: form.username,
            email: form.email,
            emailVerified: form.emailVerified,
            provider: form.provider,
          });
          const changed = (result as { changed: string[] }).changed;
          done(changed.length ? `Saved ${changed.join(", ")} for ${form.email.trim().toLowerCase()}` : "Nothing changed");
        }}
      >
        <Field label="Name">{(id) => <Input id={id} value={form.name} onChange={(e) => set({ name: e.target.value })} autoComplete="off" />}</Field>
        <Field label="Username">{(id) => <Input id={id} value={form.username} onChange={(e) => set({ username: e.target.value })} autoComplete="off" />}</Field>
        <Field label="Email" hint="The address they sign in with. Stored in lowercase.">
          {(id) => <Input id={id} type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} autoComplete="off" />}
        </Field>
        <Toggle checked={form.emailVerified} onChange={(emailVerified) => set({ emailVerified })} label="Email is verified" />
        <Field
          label="Signs in with"
          hint="LibreChat accepts a Google or other social sign-in for this account only when it matches. A saved password keeps working either way."
        >
          {(id) => (
            <Select id={id} value={form.provider} onChange={(e) => set({ provider: e.target.value })}>
              {SIGN_IN_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              {!SIGN_IN_PROVIDERS.some((p) => p.id === form.provider) && <option value={form.provider}>{form.provider}</option>}
            </Select>
          )}
        </Field>
        {target && form.provider !== target.provider && form.provider !== "local" && (
          <Warning>
            Whoever controls the {providerLabel(form.provider)} account with this email address will be able to sign in as this user.
          </Warning>
        )}
        {target && target.provider !== "local" && (
          <Warning>This account signs in with {target.provider}. Changing the email here can break the link to that provider.</Warning>
        )}
        {isSelf && <Warning>This is your own account. Sign in to this panel with the new email next time.</Warning>}
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "signout"}
        onClose={close}
        title="Sign out everywhere?"
        confirmLabel="End all sessions"
        onConfirm={async () => {
          const result = await patch({ action: "signout" });
          done(`Ended ${(result as { sessionsDeleted: number }).sessionsDeleted} session(s) of ${target!.email}`);
        }}
      >
        <p>
          Deletes every saved LibreChat session of <span className="font-medium break-words">{target?.email}</span>. They have to sign in again on each device.
        </p>
        <Footnote>A browser that is open right now keeps working until its short-lived access token runs out, about 15 minutes.</Footnote>
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "reset2fa"}
        onClose={close}
        title="Turn off two-factor sign-in?"
        confirmLabel="Turn off 2FA"
        danger
        onConfirm={async () => {
          await patch({ action: "reset2fa" });
          done(`Two-factor sign-in turned off for ${target!.email}`);
        }}
      >
        <p>
          Removes the authenticator secret and backup codes of <span className="font-medium break-words">{target?.email}</span>. Use this when they lost their device. Their password alone is enough to sign in until they set 2FA up again.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={type === "delete"}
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
          Removes <span className="font-medium break-words">{target?.email}</span> and their conversations, messages, presets, agents, prompts, shared links, keys and sessions from the database. This cannot be undone.
        </p>
        <Warning>
          Uploaded file contents on disk or S3 and RAG embeddings are not removed. Only LibreChat&apos;s own{" "}
          <code className="rounded bg-fill px-1 py-0.5 text-xs whitespace-nowrap">npm run delete-user</code> cleans those. If you only need to block access, ban the user instead.
        </Warning>
        <Toggle
          checked={form.deleteTransactions}
          onChange={(deleteTransactions) => set({ deleteTransactions })}
          label="Also delete their usage history"
          hint="Removes them from usage stats."
        />
        <Field label={`Type ${target?.email ?? ""} to confirm`}>
          {(id) => <Input id={id} value={form.confirmEmail} onChange={(e) => set({ confirmEmail: e.target.value })} autoComplete="off" spellCheck={false} />}
        </Field>
      </ConfirmDialog>
    </UserActionsContext.Provider>
  );
}
