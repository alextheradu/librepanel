"use client";

import { Plus, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { SOCIAL_LOGIN_PROVIDERS, readRegistration, setRegistration } from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { ChipList, FormActions, MoveButtons } from "./settings-shared";
import { Button, Card, IconButton, Select } from "./ui";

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

const Edited = () => <span className="ml-2 text-xs font-medium text-warn">Edited</span>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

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

  const signIn = (
    <Link href="/auth" className="text-accent hover:underline">
      Sign-in settings
    </Link>
  );

  return (
    <div className="space-y-6">
      <Card
        title={
          <>
            Allowed email domains
            {!same(domains, current.allowedDomains) && <Edited />}
          </>
        }
        description={
          <>
            Only emails at these domains can register, with a password or through a social login. An empty list allows any domain. Whether registration is open at all is set under {signIn}.
          </>
        }
      >
        <ChipList
          values={domains}
          onChange={setDomains}
          placeholder="example.com"
          addLabel="Add domain"
          mono
          normalize={(v) => v.trim().toLowerCase().replace(/^@/, "")}
          emptyText="No restriction: any email domain is accepted."
        />
      </Card>

      <Card
        flush
        title={
          <>
            Social login buttons
            {!same(logins, current.socialLogins) && <Edited />}
          </>
        }
        description={
          <>
            The order of the buttons on LibreChat&apos;s login page. A provider only appears once its client ID and secret are set under {signIn} and social login is allowed there.
          </>
        }
      >
        <div className="inset-rows">
          <ol className="inset-rows">
            {shown.map((provider, i) => (
              <li key={provider} className="flex min-h-11 items-center gap-3 py-1.5 pr-2.5 pl-4 text-sm">
                <span aria-hidden className="w-4 text-xs text-muted tabular">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {PROVIDER_LABELS[provider] ?? provider} <code className="ml-1 font-mono text-xs text-muted">{provider}</code>
                </span>
                <div className="flex shrink-0 items-center">
                  <MoveButtons index={i} count={shown.length} onMove={move} label={provider} />
                  <IconButton label={`Remove ${provider}`} onClick={() => setLogins(shown.filter((p) => p !== provider))}>
                    <X />
                  </IconButton>
                </div>
              </li>
            ))}
            {!shown.length && <li className="flex min-h-11 items-center px-4 py-2.5 text-sm text-muted">No social login buttons are shown.</li>}
          </ol>
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            {available.length > 0 && (
              <>
                <div className="w-44">
                  <Select aria-label="Provider to add" value={adding} onChange={(e) => setAdding(e.target.value)}>
                    <option value="">Add a provider…</option>
                    {available.map((p) => (
                      <option key={p} value={p}>
                        {PROVIDER_LABELS[p] ?? p}
                      </option>
                    ))}
                  </Select>
                </div>
                <Button
                  disabled={!adding}
                  onClick={() => {
                    setLogins([...shown, adding]);
                    setAdding("");
                  }}
                >
                  <Plus aria-hidden /> Add
                </Button>
              </>
            )}
            {logins !== null ? (
              <Button variant="plain" className="ml-auto" onClick={() => setLogins(null)}>
                Use LibreChat&apos;s default order
              </Button>
            ) : (
              <p className="ml-auto text-xs text-muted">Not set in the file: LibreChat&apos;s default order is shown.</p>
            )}
          </div>
        </div>
      </Card>

      <div className={`rounded-xl [&>div]:border-t-0 ${dirty ? "sticky bottom-4 z-20 bg-elevated shadow-pop" : "bg-surface"}`}>
        <FormActions
          dirty={dirty}
          invalid={invalid}
          onReset={() => {
            setDomains(current.allowedDomains);
            setLogins(current.socialLogins);
          }}
          onReview={() => next !== null && propose(() => next, "registration settings")}
        />
      </div>
    </div>
  );
}
