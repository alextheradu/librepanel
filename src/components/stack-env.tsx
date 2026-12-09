"use client";

import { Eye, EyeOff, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ApiError, api, useApi } from "@/lib/client";
import { criticalReason, describeEnvChanges, isSecretKey, isValidEnvKey, type EnvVarView } from "@/lib/stack-shared";
import { RedeployButton } from "./redeploy";
import { useToast } from "./toast";
import { Badge, Button, Card, ConfirmDialog, Input, Notice, Spinner, Table, Td, Th } from "./ui";

type EnvListing = { vars: EnvVarView[]; hash: string };
type SaveResult = { changed: boolean; added: string[]; updated: string[]; removed: string[] };

const MASK = "••••••••••••";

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
    <div className="space-y-4">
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
            title={`Environment variables (${vars.length})`}
            description="Stored in the compose service's Environment in Dokploy. A variable reaches a container only if the compose file passes it through."
            actions={
              <>
                <div className="w-48">
                  <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name" aria-label="Filter variables by name" />
                </div>
                {changes.length > 0 && <Button onClick={discard}>Discard edits</Button>}
                <Button variant="primary" disabled={!changes.length} onClick={() => setReviewing(true)}>
                  Review &amp; save{changes.length ? ` (${changes.length})` : ""}
                </Button>
              </>
            }
            flush
          >
            <Table head={<><Th>Name</Th><Th>Value</Th><Th align="right">Actions</Th></>}>
              {shown.map((v) => {
                const pending = updates[v.key];
                const removed = pending === null;
                const isRevealed = v.key in revealed;
                const isReplacing = replacing.includes(v.key);
                const edited = typeof pending === "string";
                return (
                  <tr key={v.key} className={removed ? "opacity-60" : undefined}>
                    <Td className="align-top">
                      <div className={`font-mono text-xs font-medium break-all ${removed ? "line-through" : ""}`}>{v.key}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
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
                        {edited && <Badge tone="accent">edited</Badge>}
                        {removed && <Badge tone="danger">will be removed</Badge>}
                      </div>
                    </Td>
                    <Td className="w-[55%] min-w-64 align-top">
                      {removed ? (
                        <span className="text-sm text-muted">—</span>
                      ) : !v.secret ? (
                        <Input
                          value={pending ?? v.value ?? ""}
                          onChange={(e) => edit(v.key, e.target.value, v.value)}
                          aria-label={`Value of ${v.key}`}
                          spellCheck={false}
                          autoComplete="off"
                          className="font-mono text-xs"
                        />
                      ) : isRevealed ? (
                        <Input
                          value={pending ?? revealed[v.key]}
                          onChange={(e) => edit(v.key, e.target.value, revealed[v.key])}
                          aria-label={`Value of ${v.key}`}
                          spellCheck={false}
                          autoComplete="off"
                          className="font-mono text-xs"
                        />
                      ) : isReplacing ? (
                        <Input
                          type="password"
                          value={pending ?? ""}
                          onChange={(e) => setUpdate(v.key, e.target.value === "" ? undefined : e.target.value)}
                          placeholder="New value (the current one stays hidden)"
                          aria-label={`New value for ${v.key}`}
                          autoComplete="new-password"
                          className="font-mono text-xs"
                        />
                      ) : (
                        <span className="inline-flex h-9 items-center font-mono text-xs text-muted" aria-label={v.isSet ? "Hidden value" : "Empty"}>
                          {v.isSet ? MASK : "(empty)"}
                        </span>
                      )}
                    </Td>
                    <Td align="right" className="align-top">
                      <div className="flex justify-end gap-1.5">
                        {removed ? (
                          <Button size="sm" onClick={() => setUpdate(v.key, undefined)}>
                            <Undo2 className="size-3.5" aria-hidden /> Keep
                          </Button>
                        ) : (
                          <>
                            {v.secret && !isRevealed && !isReplacing && (
                              <>
                                <Button size="sm" onClick={() => reveal(v.key)} loading={revealing === v.key}>
                                  <Eye className="size-3.5" aria-hidden /> Reveal
                                </Button>
                                <Button size="sm" onClick={() => setReplacing((prev) => [...prev, v.key])}>
                                  <Pencil className="size-3.5" aria-hidden /> Replace
                                </Button>
                              </>
                            )}
                            {v.secret && isRevealed && (
                              <Button size="sm" onClick={() => hide(v.key)}>
                                <EyeOff className="size-3.5" aria-hidden /> Hide
                              </Button>
                            )}
                            {v.secret && isReplacing && (
                              <Button size="sm" onClick={() => cancelReplace(v.key)}>Cancel</Button>
                            )}
                            <Button size="sm" variant="ghost" aria-label={`Remove ${v.key}`} title="Remove this variable" onClick={() => setUpdate(v.key, null)}>
                              <Trash2 className="size-3.5 text-danger" aria-hidden />
                            </Button>
                          </>
                        )}
                      </div>
                    </Td>
                  </tr>
                );
              })}
              {addedKeys.map((key) => (
                <tr key={`new:${key}`}>
                  <Td className="align-top">
                    <div className="font-mono text-xs font-medium break-all">{key}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge tone="ok">new</Badge>
                      {isSecretKey(key) && <Badge>secret</Badge>}
                    </div>
                  </Td>
                  <Td className="w-[55%] min-w-64 align-top">
                    <Input
                      type={isSecretKey(key) ? "password" : "text"}
                      value={updates[key] ?? ""}
                      onChange={(e) => setUpdate(key, e.target.value)}
                      aria-label={`Value of ${key}`}
                      spellCheck={false}
                      autoComplete={isSecretKey(key) ? "new-password" : "off"}
                      className="font-mono text-xs"
                    />
                  </Td>
                  <Td align="right" className="align-top">
                    <Button size="sm" variant="ghost" aria-label={`Do not add ${key}`} title="Do not add this variable" onClick={() => setUpdate(key, undefined)}>
                      <Trash2 className="size-3.5 text-danger" aria-hidden />
                    </Button>
                  </Td>
                </tr>
              ))}
              {!shown.length && !addedKeys.length && (
                <tr><Td className="text-muted">{needle ? "No variable matches the filter." : "No variables are set."}</Td><Td /><Td /></tr>
              )}
            </Table>
          </Card>

          <Card title="Add a variable" description="It is added to your pending edits. Nothing is written until you review and save.">
            <form
              className="grid gap-3 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto] sm:items-start"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <div className="space-y-1">
                <Input
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="NAME"
                  aria-label="New variable name"
                  aria-invalid={newKeyError ? true : undefined}
                  spellCheck={false}
                  autoComplete="off"
                  className="font-mono text-xs"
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
                className="font-mono text-xs"
              />
              <Button type="submit" disabled={!trimmedKey || Boolean(newKeyError)}>
                <Plus className="size-4" aria-hidden /> Add
              </Button>
            </form>
            <p className="mt-3 text-xs text-muted">
              To hand a new variable to a service, also add a line such as <span className="font-mono">- NAME=${"{NAME}"}</span> under that
              service&apos;s <span className="font-mono">environment:</span> on the Compose file tab.
            </p>
          </Card>
        </>
      )}

      <ConfirmDialog
        open={reviewing}
        onClose={() => setReviewing(false)}
        title="Save these environment changes?"
        confirmLabel="Save to Dokploy"
        danger={criticalChanges.length > 0}
        onConfirm={save}
      >
        <ul className="space-y-1.5">
          {changes.map((c) => (
            <li key={`${c.kind}:${c.key}`} className="rounded-md border border-border px-3 py-2">
              <span className={c.kind === "add" ? "text-ok" : c.kind === "remove" ? "text-danger" : "text-accent"}>
                {c.kind === "add" ? "Add" : c.kind === "remove" ? "Remove" : "Change"}
              </span>{" "}
              <span className="font-mono text-xs font-medium break-all">{c.key}</span>
              <div className="mt-0.5 font-mono text-xs break-all text-muted">
                {c.kind === "remove" && "The variable is deleted."}
                {c.kind === "add" && (c.secret ? "value hidden" : JSON.stringify(c.value))}
                {c.kind === "update" && (c.secret ? "new value hidden" : `${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`)}
              </div>
            </li>
          ))}
        </ul>
        {criticalChanges.length > 0 && (
          <div role="alert" className="space-y-1 rounded-md border border-warn/50 px-3 py-2 text-warn">
            <p className="font-medium">Check these before saving</p>
            <ul className="list-disc space-y-1 pl-5 text-text/80">
              {criticalChanges.map((c) => (
                <li key={c.key}>
                  <span className="font-mono text-xs">{c.key}</span>: {criticalReason(c.key)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-muted">
          Other lines and comments in the environment are left as they are. Running containers keep their current values until you redeploy.
        </p>
      </ConfirmDialog>
    </div>
  );
}
