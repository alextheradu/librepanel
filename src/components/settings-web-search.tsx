"use client";

import { useId, useMemo, useState } from "react";
import { useApi } from "@/lib/client";
import {
  WEB_SEARCH_KEYLESS,
  WEB_SEARCH_PARTS,
  WEB_SEARCH_PROVIDERS,
  WEB_SEARCH_SAFE_SEARCH,
  readInterface,
  readWebSearch,
  setWebSearch,
  webSearchEnvVars,
  type WebSearchForm,
} from "@/lib/config-schema";
import type { EnvVarView } from "@/lib/stack-shared";
import { LIBRECHAT_SERVICE, composeEndpoints } from "@/lib/web-search";
import type { Propose } from "./config-save";
import { FormActions } from "./settings-shared";
import { Badge, Button, ButtonLink, Card, EmptyState, Notice, Row, Select } from "./ui";

const FORM_KEYS: Array<keyof WebSearchForm> = ["searchProvider", "scraperProvider", "rerankerType", "safeSearch"];

/** How a variable stands in the stack's environment. Its value is never read here. */
type KeyStatus = "set" | "empty" | "missing";
const STATUS_LABEL: Record<KeyStatus, string> = { set: "Set", empty: "Empty", missing: "Not defined" };
const STATUS_PHRASE: Record<KeyStatus, string> = { set: "is set", empty: "is empty", missing: "is not defined" };

const mono = (text: string) => <code className="font-mono">{text}</code>;

export function WebSearchSettings({ text, propose }: { text: string; propose: Propose }) {
  const id = useId();
  const current = useMemo(() => readWebSearch(text), [text]);
  const [draft, setDraft] = useState(current);
  const edited = (key: keyof WebSearchForm) => draft[key] !== current[key];
  const label = (name: string, key: keyof WebSearchForm) => (
    <>
      {name}
      {edited(key) && <span className="ml-2 text-xs font-medium text-warn">Edited</span>}
    </>
  );

  // Both are read-only lookups on the stack. When one fails, the part that needs it is left out.
  const env = useApi<{ vars: EnvVarView[] }>("/api/stack/env");
  const compose = useApi<{ text: string }>("/api/stack/compose");

  const next = useMemo(() => {
    // Only what the admin changed, so a value the form cannot show is never rewritten.
    const changes: Partial<WebSearchForm> = { ...draft };
    for (const key of FORM_KEYS) if (draft[key] === current[key]) delete changes[key];
    try {
      return setWebSearch(text, changes);
    } catch {
      return null;
    }
  }, [text, draft, current]);
  const dirty = next !== null ? next !== text : FORM_KEYS.some(edited);

  const keys = useMemo(() => webSearchEnvVars(text, draft), [text, draft]);
  const stackVars = Array.isArray(env.data?.vars) ? env.data.vars : null;
  const statusOf = (name: string): KeyStatus | null => {
    if (!stackVars) return null;
    const found = stackVars.find((v) => v.key === name);
    return !found ? "missing" : found.isSet ? "set" : "empty";
  };
  const missing = keys.flatMap((key) => {
    const status = statusOf(key.name);
    return key.required && status !== null && status !== "set" ? [{ name: key.name, status }] : [];
  });

  const hidden = useMemo(() => readInterface(text).webSearch === false, [text]);
  const endpoints = useMemo(() => (compose.data ? composeEndpoints(compose.data.text) : null), [compose.data]);
  const agentsOff = endpoints?.kind === "set" && !endpoints.agents ? endpoints : null;

  const anyChosen = WEB_SEARCH_PARTS.some((part) => draft[part.key] !== null);

  return (
    <div className="space-y-6">
      {(hidden || agentsOff || missing.length > 0) && (
        <div className="space-y-3">
          {hidden && (
            <Notice tone="warn" title="Web search is hidden from users">
              {mono("interface.webSearch")} is off in this file. Turn on Web search in{" "}
              <a href="/settings#interface" className="text-accent hover:underline">
                Interface settings
              </a>{" "}
              to show it.
            </Notice>
          )}
          {agentsOff && (
            <Notice
              tone="warn"
              title="Web search needs the Agents endpoint"
              action={
                <ButtonLink href="/stack#compose" size="sm">
                  Open compose file
                </ButtonLink>
              }
            >
              The compose file sets {mono(`ENDPOINTS=${agentsOff.endpoints.join(",")}`)} for the {mono(LIBRECHAT_SERVICE)} service. Users only see web search when that
              list includes {mono("agents")}.
            </Notice>
          )}
          {missing.length > 0 && (
            <Notice tone="warn" title={missing.length === 1 ? "A required key is missing" : "Required keys are missing"}>
              {missing.map((key, i) => (
                <span key={key.name}>
                  {i > 0 && (i === missing.length - 1 ? " and " : ", ")}
                  {mono(key.name)} {STATUS_PHRASE[key.status]}
                </span>
              ))}{" "}
              on the stack. The selected providers cannot run without {missing.length === 1 ? "it" : "them"}.
            </Notice>
          )}
        </div>
      )}

      <Card
        flush
        title="Web search"
        description="Lets models search the web and read the pages they find. Search queries and the addresses of pages being read are sent to the providers you choose."
      >
        <div className="inset-rows">
          {WEB_SEARCH_PARTS.map((part) => {
            const value = draft[part.key];
            return (
              <Row key={part.key} htmlFor={`${id}-${part.key}`} label={label(part.label, part.key)} hint={part.hint}>
                <div className="w-48">
                  <Select id={`${id}-${part.key}`} value={value ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [part.key]: e.target.value || null }))}>
                    <option value="">Not set</option>
                    {part.options.map((option) => (
                      <option key={option} value={option}>
                        {WEB_SEARCH_PROVIDERS[option].label}
                      </option>
                    ))}
                    {value !== null && !part.options.includes(value) && <option value={value}>{value} (not recognized)</option>}
                  </Select>
                </div>
              </Row>
            );
          })}
          <Row htmlFor={`${id}-safeSearch`} label={label("Safe search", "safeSearch")} hint="Filters explicit results. LibreChat uses Moderate when this is not set.">
            <div className="w-48">
              <Select
                id={`${id}-safeSearch`}
                value={draft.safeSearch === null ? "" : String(draft.safeSearch)}
                onChange={(e) => setDraft((d) => ({ ...d, safeSearch: e.target.value === "" ? null : Number(e.target.value) }))}
              >
                <option value="">Not set</option>
                {WEB_SEARCH_SAFE_SEARCH.map((level) => (
                  <option key={level.value} value={level.value}>
                    {level.label}
                  </option>
                ))}
                {draft.safeSearch !== null && !WEB_SEARCH_SAFE_SEARCH.some((level) => level.value === draft.safeSearch) && (
                  <option value={draft.safeSearch}>{draft.safeSearch} (not recognized)</option>
                )}
              </Select>
            </div>
          </Row>
          <Row
            label="Keyless setup"
            hint={<>No API key needed. The public endpoints are rate limited; an optional {mono("KEENABLE_API_KEY")} lifts the limit.</>}
          >
            <Button onClick={() => setDraft((d) => ({ ...d, ...WEB_SEARCH_KEYLESS }))}>Use the keyless setup</Button>
          </Row>
        </div>
        <FormActions dirty={dirty} onReset={() => setDraft(current)} onReview={() => next !== null && propose(() => next, "web search settings")} />
      </Card>

      <Card
        flush
        title="Keys"
        description={
          <>
            The selected providers read these from LibreChat&apos;s environment, not from librechat.yaml. A variable only reaches LibreChat when the compose file lists it under the{" "}
            {mono(LIBRECHAT_SERVICE)} service.
          </>
        }
        actions={
          <ButtonLink href="/stack#env" size="sm">
            Open environment
          </ButtonLink>
        }
      >
        {keys.length > 0 ? (
          <div className="inset-rows">
            {keys.map((key) => {
              const status = statusOf(key.name);
              return (
                <Row
                  key={key.name}
                  label={<code className="font-mono text-[13px] break-all">{key.name}</code>}
                  hint={`${key.required ? "Required" : "Optional"} · ${key.providers.join(", ")}`}
                >
                  {status && <Badge tone={status === "set" ? "ok" : key.required ? "warn" : "neutral"}>{STATUS_LABEL[status]}</Badge>}
                </Row>
              );
            })}
          </div>
        ) : (
          <EmptyState title={anyChosen ? "No variables to set" : "No provider selected"}>
            {anyChosen ? "The selected providers read nothing from the environment." : "Choose a provider above to see which variables it reads."}
          </EmptyState>
        )}
        {keys.length > 0 && !stackVars && env.error && (
          <p className="border-t border-border px-4 py-2.5 text-xs text-muted">Status is not shown because the panel could not read the stack&apos;s environment.</p>
        )}
      </Card>
    </div>
  );
}
