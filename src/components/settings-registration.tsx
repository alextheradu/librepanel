"use client";

import { Plus, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { SOCIAL_LOGIN_PROVIDERS, readRegistration, setRegistration } from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { ChipList, FormActions, MoveButtons } from "./settings-shared";
import { Button, Card, Select } from "./ui";

const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  facebook: "Facebook",
  openid: "OpenID Connect",
  github: "GitHub",
  discord: "Discord",
  saml: "SAML",
  apple: "Apple",
};

export function RegistrationSettings({ text, propose }: { text: string; propose: Propose }) {
  const current = useMemo(() => readRegistration(text), [text]);
  const [domains, setDomains] = useState(current.allowedDomains);
  /** null: the key is absent and LibreChat's default order applies. */
  const [logins, setLogins] = useState<string[] | null>(current.socialLogins);
  const [adding, setAdding] = useState("");

  const shown = logins ?? current.effectiveSocialLogins;
  const available = SOCIAL_LOGIN_PROVIDERS.filter((p) => !shown.includes(p));
  const badDomain = domains.find((d) => !DOMAIN.test(d));
  const invalid = badDomain ? `"${badDomain}" is not a domain. Enter it like example.com, without @ or https://.` : null;

  const next = useMemo(() => {
    try {
      return setRegistration(text, { allowedDomains: domains, socialLogins: logins });
    } catch {
      return null;
    }
  }, [text, domains, logins]);
  const dirty = next !== null && next !== text;

  const move = (from: number, to: number) => {
    const list = [...shown];
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    setLogins(list);
  };

  return (
    <Card flush title="Registration" description="Who may create an account, and which sign-in buttons the login page shows.">
      <div className="space-y-6 p-4">
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Allowed email domains</h3>
          <p className="text-xs text-muted">
            When the list has entries, only emails at these domains can register, with a password or through a social login. Empty means any domain. Whether registration is open at all is set under{" "}
            <Link href="/auth" className="underline">Sign-in settings</Link>.
          </p>
          <ChipList
            values={domains}
            onChange={setDomains}
            placeholder="example.com"
            addLabel="Add domain"
            mono
            normalize={(v) => v.trim().toLowerCase().replace(/^@/, "")}
            emptyText="No restriction: any email domain is accepted."
          />
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Social login buttons</h3>
          <p className="text-xs text-muted">
            The order of the buttons on LibreChat&apos;s login page. A provider only appears once its client ID and secret are set under{" "}
            <Link href="/auth" className="underline">Sign-in settings</Link> and social login is allowed there.
          </p>
          {logins === null && <p className="text-xs text-muted">Not set in the file: LibreChat&apos;s default order is shown.</p>}
          <ol className="divide-y divide-border rounded-md border border-border">
            {shown.map((provider, i) => (
              <li key={provider} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                <span className="w-5 text-xs text-muted tabular">{i + 1}</span>
                <span className="flex-1">
                  {PROVIDER_LABELS[provider] ?? provider} <code className="ml-1 font-mono text-xs text-muted">{provider}</code>
                </span>
                <MoveButtons index={i} count={shown.length} onMove={move} label={provider} />
                <button type="button" aria-label={`Remove ${provider}`} title="Remove" onClick={() => setLogins(shown.filter((p) => p !== provider))} className="rounded p-1.5 text-muted hover:bg-surface-2 hover:text-danger">
                  <X className="size-4" />
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-3 py-2 text-sm text-muted">No social login buttons are shown.</li>}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            {available.length > 0 && (
              <>
                <Select aria-label="Provider to add" value={adding} onChange={(e) => setAdding(e.target.value)} className="max-w-48">
                  <option value="">Add a provider…</option>
                  {available.map((p) => (
                    <option key={p} value={p}>
                      {PROVIDER_LABELS[p] ?? p}
                    </option>
                  ))}
                </Select>
                <Button
                  disabled={!adding}
                  onClick={() => {
                    setLogins([...shown, adding]);
                    setAdding("");
                  }}
                >
                  <Plus className="size-4" aria-hidden /> Add
                </Button>
              </>
            )}
            {logins !== null && (
              <Button variant="ghost" onClick={() => setLogins(null)}>
                Use LibreChat&apos;s default order
              </Button>
            )}
          </div>
        </section>
      </div>
      <FormActions
        dirty={dirty}
        invalid={invalid}
        onReset={() => {
          setDomains(current.allowedDomains);
          setLogins(current.socialLogins);
        }}
        onReview={() => next !== null && propose(() => next, "registration settings")}
      />
    </Card>
  );
}
