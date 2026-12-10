"use client";

import { Eye, EyeOff, Pencil, Plus, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ApiError, api, useApi } from "@/lib/client";
import { criticalReason, describeEnvChanges, isSecretKey, isValidEnvKey, type EnvVarView } from "@/lib/stack-shared";
import { RedeployButton } from "./redeploy";
import { useToast } from "./toast";
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Notice, SearchInput, Spinner } from "./ui";

type EnvListing = { vars: EnvVarView[]; hash: string };
type SaveResult = { changed: boolean; added: string[]; updated: string[]; removed: string[] };

const MASK = "••••••••••••";

/** Name, value, one action. On narrow screens the value drops to its own line under the name. */
const ROW_CLASS =
  "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 py-2.5 pr-2.5 pl-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]";

/** Values are code. 16px stays on small screens so iOS does not zoom into the field. */
const VALUE_CLASS = "font-mono md:text-[13px]!";

export function StackEnv() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<EnvListing>("/api/stack/env");
  /** Pending edits: key -> new value, or null to remove the variable. */
  const [updates, setUpdates] = useState<Record<string, string | null>>({});
  /** Secret values the admin asked to see, kept only in this component's memory. */
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  /** Secrets being overwritten without first revealing the old value. */
  const [replacing, setReplacing] = useState<string[]>([]);
  const [revealing, setRevealing] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [needsRedeploy, setNeedsRedeploy] = useState(false);

  const vars = useMemo(() => data?.vars ?? [], [data]);
  const known = useMemo(() => new Set(vars.map((v) => v.key)), [vars]);
  const addedKeys = Object.keys(updates).filter((k) => !known.has(k) && updates[k] !== null);
  const changes = useMemo(() => describeEnvChanges(vars, updates), [vars, updates]);

  const setUpdate = (key: string, value: string | null | undefined) =>
    setUpdates((prev) => {
      const next = { ...prev };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });

  /** Typing a value back to what is stored drops the pending edit. */
  const edit = (key: string, value: string, stored: string | null) => setUpdate(key, value === stored ? undefined : value);

  const reveal = async (key: string) => {
    setRevealing(key);
    try {
      const result = await api<{ value: string }>("/api/stack/env/reveal", { method: "POST", body: { key } });
      setRevealed((prev) => ({ ...prev, [key]: result.value }));
      setReplacing((prev) => prev.filter((k) => k !== key));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), "error");
    } finally {
      setRevealing(null);
    }
  };

  const hide = (key: string) => {
    setRevealed((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setUpdate(key, undefined);
  };

  const cancelReplace = (key: string) => {
    setReplacing((prev) => prev.filter((k) => k !== key));
    setUpdate(key, undefined);
  };

  const trimmedKey = newKey.trim();
  const newKeyError = !trimmedKey
    ? null
    : !isValidEnvKey(trimmedKey)
      ? "Use letters, digits and underscores; do not start with a digit."
      : known.has(trimmedKey) && updates[trimmedKey] !== null
        ? "Already defined. Edit it in the table."
        : addedKeys.includes(trimmedKey)
          ? "Already added below."
          : null;

  const add = () => {
    if (!trimmedKey || newKeyError) return;
    setUpdate(trimmedKey, newValue);
    setNewKey("");
    setNewValue("");
  };

  const discard = () => {
    setUpdates({});
    setReplacing([]);
  };

  const save = async () => {
    const result = await api<SaveResult>("/api/stack/env", {
      method: "PUT",
      body: { updates, expectedHash: data?.hash },
    });
    setUpdates({});
    setReplacing([]);
    setRevealed({});
    setNeedsRedeploy(result.changed);
    toast(result.changed ? "Environment saved in Dokploy" : "Nothing to change");
    reload();
  };

  const needle = filter.trim().toLowerCase();
  const shown = needle ? vars.filter((v) => v.key.toLowerCase().includes(needle)) : vars;
  const criticalChanges = changes.filter((c) => criticalReason(c.key));

  return (
    <>
      <div className="space-y-6">
        {error && <Notice tone="danger" title="Could not read the environment from Dokploy">{error}</Notice>}
        {needsRedeploy && (
          <Notice
            tone="accent"
            title="Saved, not yet live"
            action={<RedeployButton reason="apply environment changes" variant="primary" onQueued={() => setNeedsRedeploy(false)} />}
          >
            Containers keep their old environment until the stack is redeployed.
          </Notice>
        )}
        {loading && !data && <Spinner />}

        {data && (
          <>
            <Card
              title={
                <>
                  Environment variables <span className="tabular font-normal text-muted">{vars.length}</span>
                </>
              }
              description="Stored in the compose service's Environment in Dokploy. A variable reaches a container only if the compose file passes it through."
              actions={
                <>
                  <SearchInput
                    className="w-48"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter by name"
                    aria-label="Filter variables by name"
                  />
                  {changes.length > 0 && <Button onClick={discard}>Discard edits</Button>}
                  <Button
                    variant={needsRedeploy && !changes.length ? "secondary" : "primary"}
                    disabled={!changes.length}
                    onClick={() => setReviewing(true)}
                  >
                    Review and save{changes.length ? ` (${changes.length})` : ""}
                  </Button>
                </>
              }
              flush
            >
              {shown.length || addedKeys.length ? (
                <ul className="inset-rows">
                  {shown.map((v) => {
                    const pending = updates[v.key];
                    const removed = pending === null;
                    const isRevealed = v.key in revealed;
                    const isReplacing = replacing.includes(v.key);
                    const edited = typeof pending === "string";
                    return (
                      <li key={v.key} className={ROW_CLASS}>
                        <div className="min-w-0 sm:pt-1.5">
                          <div className={`font-mono text-[13px] font-medium break-all ${removed ? "text-muted line-through" : ""}`}>{v.key}</div>
                          {(v.secret || v.critical || v.duplicate || !v.referenced || edited || removed) && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {edited && <Badge tone="accent">edited</Badge>}
                              {removed && <Badge tone="danger">will be removed</Badge>}
                              {v.secret && <Badge>secret</Badge>}
                              {v.critical && <span title={v.critical}><Badge tone="warn">critical</Badge></span>}
                              {v.duplicate && (
                                <span title="Defined on more than one line. The last one wins; saving an edit to it removes the extra lines.">
                                  <Badge tone="warn">defined twice</Badge>
                                </span>
                              )}
                              {!v.referenced && (
                                <span title="The compose file never mentions this variable, so no container receives it.">
                                  <Badge>not used in compose file</Badge>
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="col-span-2 row-start-2 flex min-h-8 min-w-0 items-center gap-2 sm:col-span-1 sm:row-start-auto">
                          {removed ? (
                            <span className="text-[13px] text-muted">Removed when you save.</span>
                          ) : !v.secret ? (
                            <Input
                              value={pending ?? v.value ?? ""}
                              onChange={(e) => edit(v.key, e.target.value, v.value)}
                              aria-label={`Value of ${v.key}`}
                              spellCheck={false}
                              autoComplete="off"
                              className={VALUE_CLASS}
                            />
                          ) : isRevealed ? (
                            <>
                              <Input
                                value={pending ?? revealed[v.key]}
                                onChange={(e) => edit(v.key, e.target.value, revealed[v.key])}
                                aria-label={`Value of ${v.key}`}
                                spellCheck={false}
                                autoComplete="off"
                                className={VALUE_CLASS}
                              />
                              <Button size="sm" onClick={() => hide(v.key)}>
                                <EyeOff aria-hidden /> Hide
                              </Button>
                            </>
                          ) : isReplacing ? (
                            <>
                              <Input
                                type="password"
                                value={pending ?? ""}
                                onChange={(e) => setUpdate(v.key, e.target.value === "" ? undefined : e.target.value)}
                                placeholder="New value (the current one stays hidden)"
                                aria-label={`New value for ${v.key}`}
                                autoComplete="new-password"
                                className={VALUE_CLASS}
                              />
                              <Button size="sm" onClick={() => cancelReplace(v.key)}>Cancel</Button>
                            </>
                          ) : (
                            <>
                              <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-muted" aria-label={v.isSet ? "Hidden value" : "Empty"}>
                                {v.isSet ? MASK : "(empty)"}
                              </span>
                              <Button size="sm" onClick={() => reveal(v.key)} loading={revealing === v.key}>
                                {revealing !== v.key && <Eye aria-hidden />} Reveal
                              </Button>
                              <Button size="sm" onClick={() => setReplacing((prev) => [...prev, v.key])}>
                                <Pencil aria-hidden /> Replace
                              </Button>
                            </>
                          )}
                        </div>

                        <div className="col-start-2 row-start-1 flex justify-end sm:col-start-3">
                          {removed ? (
                            <IconButton label={`Keep ${v.key}`} onClick={() => setUpdate(v.key, undefined)}>
                              <Undo2 aria-hidden />
                            </IconButton>
                          ) : (
                            <IconButton label={`Remove ${v.key}`} onClick={() => setUpdate(v.key, null)}>
                              <Trash2 aria-hidden />
                            </IconButton>
                          )}
                        </div>
                      </li>
                    );
                  })}
                  {addedKeys.map((key) => (
                    <li key={`new:${key}`} className={ROW_CLASS}>
                      <div className="min-w-0 sm:pt-1.5">
                        <div className="font-mono text-[13px] font-medium break-all">{key}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge tone="ok">new</Badge>
                          {isSecretKey(key) && <Badge>secret</Badge>}
                        </div>
                      </div>
                      <div className="col-span-2 row-start-2 flex min-h-8 min-w-0 items-center sm:col-span-1 sm:row-start-auto">
                        <Input
                          type={isSecretKey(key) ? "password" : "text"}
                          value={updates[key] ?? ""}
                          onChange={(e) => setUpdate(key, e.target.value)}
                          aria-label={`Value of ${key}`}
                          spellCheck={false}
                          autoComplete={isSecretKey(key) ? "new-password" : "off"}
                          className={VALUE_CLASS}
                        />
                      </div>
                      <div className="col-start-2 row-start-1 flex justify-end sm:col-start-3">
                        <IconButton label={`Do not add ${key}`} onClick={() => setUpdate(key, undefined)}>
                          <Trash2 aria-hidden />
                        </IconButton>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={needle ? "No variable matches the filter" : "No variables are set"}>
                  {needle ? "Check the spelling, or clear the filter to see every variable." : "Add the first one below."}
                </EmptyState>
              )}
            </Card>

            <Card title="Add a variable" description="It joins your pending edits. Nothing is written until you review and save.">
              <form
                className="grid gap-2.5 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto] sm:items-start"
                onSubmit={(e) => {
                  e.preventDefault();
                  add();
                }}
              >
                <div className="space-y-1.5">
                  <Input
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    placeholder="NAME"
                    aria-label="New variable name"
                    aria-invalid={newKeyError ? true : undefined}
                    spellCheck={false}
                    autoComplete="off"
                    className={VALUE_CLASS}
                  />
                  {newKeyError && <p className="text-xs text-danger">{newKeyError}</p>}
                </div>
                <Input
                  type={trimmedKey && isSecretKey(trimmedKey) ? "password" : "text"}
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                  placeholder="value"
                  aria-label="New variable value"
                  spellCheck={false}
                  autoComplete={trimmedKey && isSecretKey(trimmedKey) ? "new-password" : "off"}
                  className={VALUE_CLASS}
                />
                <Button type="submit" disabled={!trimmedKey || Boolean(newKeyError)}>
                  <Plus aria-hidden /> Add
                </Button>
              </form>
              <p className="mt-3 text-xs text-muted">
                To hand a new variable to a service, also add a line such as <code>- NAME=${"{NAME}"}</code> under that service&apos;s{" "}
                <code>environment:</code> on the Compose file tab.
              </p>
            </Card>
          </>
        )}
      </div>

      {/* Dialogs stay outside the spaced column: its margins would override the centering of a <dialog>. */}
      <ConfirmDialog
        open={reviewing}
        onClose={() => setReviewing(false)}
        title="Save these environment changes?"
        confirmLabel="Save to Dokploy"
        danger={criticalChanges.length > 0}
        onConfirm={save}
      >
        <ul className="max-h-[40dvh] divide-y divide-border overflow-y-auto rounded-lg bg-fill">
          {changes.map((c) => (
            <li key={`${c.kind}:${c.key}`} className="px-3 py-2">
              <span className={`text-[13px] font-medium ${c.kind === "add" ? "text-ok" : c.kind === "remove" ? "text-danger" : "text-accent"}`}>
                {c.kind === "add" ? "Add" : c.kind === "remove" ? "Remove" : "Change"}
              </span>{" "}
              <span className="font-mono text-[13px] font-medium break-all">{c.key}</span>
              <div className="mt-0.5 font-mono text-xs break-all text-muted">
                {c.kind === "remove" && "The variable is deleted."}
                {c.kind === "add" && (c.secret ? "value hidden" : JSON.stringify(c.value))}
                {c.kind === "update" && (c.secret ? "new value hidden" : `${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`)}
              </div>
            </li>
          ))}
        </ul>
        {criticalChanges.length > 0 && (
          <div role="alert" className="rounded-lg bg-warn/12 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-warn">
              <TriangleAlert aria-hidden className="size-3.5" /> Check these before saving
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[13px]">
              {criticalChanges.map((c) => (
                <li key={c.key}>
                  <span className="font-mono text-xs">{c.key}</span>: {criticalReason(c.key)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-[13px] text-muted">
          Other lines and comments in the environment are left as they are. Running containers keep their current values until you redeploy.
        </p>
      </ConfirmDialog>
    </>
  );
}
