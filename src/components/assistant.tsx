"use client";

import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { Check, CircleAlert, Loader2, SendHorizontal, ShieldAlert, Square, SquarePen, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, notifyDataChanged } from "@/lib/client";
import type { ConfigIssue } from "@/lib/config-schema";
import { formatUsd } from "@/lib/money";
import { DiffView } from "./diff-view";
import { useMe } from "./shell";
import { Button } from "./ui";

/** Loose view of a tool part: the fields this UI reads, independent of each tool's exact types. */
type ToolPart = {
  type: string;
  toolCallId: string;
  state:
    | "input-streaming"
    | "input-available"
    | "approval-requested"
    | "approval-responded"
    | "output-available"
    | "output-error"
    | "output-denied";
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  errorText?: string;
  approval?: { id: string; approved?: boolean; isAutomatic?: boolean };
};

const WRITE_TOOLS = new Set(["setBalance", "createUser", "banUser", "unbanUser", "deleteUser", "editConfig", "redeploy"]);

const READ_LABELS: Record<string, string> = {
  listUsers: "Looking up users",
  getUsage: "Reading usage",
  getBalance: "Checking balance",
  readConfig: "Reading librechat.yaml",
  getDeployStatus: "Checking deploy status",
};

const SUGGESTIONS = [
  "Who spent the most in the last 7 days?",
  "Which models cost the most this month?",
  "Show the custom endpoints in librechat.yaml",
];

/** Plain-language statement of what a write will do, built from the exact arguments being approved. */
function describeWrite(name: string, input: Record<string, unknown>): { title: string; detail?: string; danger?: boolean } {
  const email = String(input.email ?? "?");
  switch (name) {
    case "setBalance":
      return { title: `Set balance of ${email} to ${formatUsd(Number(input.usd ?? 0))}`, detail: "Overwrites the current balance." };
    case "createUser":
      return { title: `Create user ${email}`, detail: "Role USER, email verified. A temporary password is generated and shown here." };
    case "banUser":
      return {
        title: `Ban ${email} ${input.hours ? `for ${input.hours} hours` : "until lifted"}`,
        detail: "Ends their sessions. Enforced only while BAN_VIOLATIONS=true on LibreChat.",
      };
    case "unbanUser":
      return { title: `Lift the ban on ${email}` };
    case "deleteUser":
      return {
        title: `Delete ${email} permanently`,
        detail: `Removes the account, conversations, messages and related records${input.deleteTransactions ? ", including usage history" : "; usage history is kept"}. Cannot be undone.`,
        danger: true,
      };
    case "editConfig":
      return { title: "Edit librechat.yaml", detail: String(input.summary ?? "") };
    case "redeploy":
      return {
        title: "Redeploy the LibreChat stack",
        detail: `${String(input.reason ?? "")} · LibreChat is briefly unavailable and this panel restarts.`,
        danger: true,
      };
    default:
      return { title: name };
  }
}

type Preview = { ok: boolean; before: string; after: string | null; issues: ConfigIssue[]; error: string | null };

/** Dry-runs the proposed config edit on the server so the admin approves a real diff. */
function ConfigEditPreview({ edits, onReady }: { edits: unknown; onReady: (ok: boolean) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const key = JSON.stringify(edits);

  useEffect(() => {
    let cancelled = false;
    api<Preview>("/api/config/preview", { method: "POST", body: { edits: JSON.parse(key) } })
      .then((p) => {
        if (cancelled) return;
        setPreview(p);
        onReady(p.ok);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setFailed(e instanceof Error ? e.message : String(e));
        onReady(false);
      });
    return () => {
      cancelled = true;
    };
    // onReady is a state setter wrapper; re-running on its identity would refetch needlessly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (failed) return <p className="text-xs text-danger">Could not build the preview: {failed}</p>;
  if (!preview) return <p className="text-xs text-muted">Building diff…</p>;
  if (preview.error || preview.after === null) {
    return <p className="text-xs text-danger">This edit cannot be applied: {preview.error}</p>;
  }
  return (
    <div className="space-y-2">
      <DiffView before={preview.before} after={preview.after} />
      {preview.issues.map((issue, i) => (
        <p key={i} className={`text-xs ${issue.level === "error" ? "text-danger" : "text-warn"}`}>
          {issue.level === "error" ? "Error" : "Warning"}
          {issue.line ? ` (line ${issue.line})` : ""}: {issue.message}
        </p>
      ))}
      {!preview.ok && <p className="text-xs text-danger">The result is not valid, so it cannot be approved.</p>}
    </div>
  );
}

function WriteResult({ name, output }: { name: string; output: Record<string, unknown> }) {
  if (name === "createUser" && typeof output.temporaryPassword === "string") {
    return (
      <div className="space-y-1 text-xs">
        <p>Temporary password (shown once, not shared with the model):</p>
        <code className="block rounded bg-surface-2 px-2 py-1.5 font-mono text-sm break-all select-all">
          {output.temporaryPassword}
        </code>
      </div>
    );
  }
  if (name === "editConfig") {
    return (
      <p className="text-xs text-muted">
        {output.saved ? `Saved. Backup: ${String(output.backup ?? "none")}. Redeploy to apply.` : "No change was needed."}
      </p>
    );
  }
  return null;
}

function WriteCard({
  part,
  name,
  respond,
}: {
  part: ToolPart;
  name: string;
  respond: (approvalId: string, approved: boolean) => void;
}) {
  const { title, detail, danger } = describeWrite(name, part.input ?? {});
  // Config edits are only approvable once the dry run says the result is valid.
  const [previewOk, setPreviewOk] = useState(name !== "editConfig");

  const status =
    part.state === "output-available"
      ? { icon: <Check className="size-3.5 text-ok" />, text: "Done" }
      : part.state === "output-error"
        ? { icon: <CircleAlert className="size-3.5 text-danger" />, text: "Failed" }
        : part.state === "output-denied" || (part.state === "approval-responded" && part.approval?.approved === false)
          ? { icon: <X className="size-3.5 text-muted" />, text: "Denied" }
          : part.state === "approval-requested"
            ? { icon: <ShieldAlert className="size-3.5 text-warn" />, text: "Needs your approval" }
            : { icon: <Loader2 className="size-3.5 animate-spin text-muted" />, text: "Working" };

  return (
    <div className={`rounded-lg border bg-bg p-3 ${danger && part.state === "approval-requested" ? "border-danger/60" : "border-border"}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
        {status.icon}
        {status.text}
      </div>
      <p className="mt-1 text-sm font-medium">{title}</p>
      {detail && <p className="mt-0.5 text-xs text-muted">{detail}</p>}

      {name === "editConfig" && part.state === "approval-requested" && (
        <div className="mt-2">
          <ConfigEditPreview edits={part.input?.edits ?? []} onReady={setPreviewOk} />
        </div>
      )}

      {part.state === "approval-requested" && part.approval && (
        <div className="mt-3 flex gap-2">
          <Button
            size="sm"
            variant={danger ? "danger" : "primary"}
            disabled={!previewOk}
            onClick={() => respond(part.approval!.id, true)}
          >
            Approve
          </Button>
          <Button size="sm" onClick={() => respond(part.approval!.id, false)}>
            Deny
          </Button>
        </div>
      )}

      {part.state === "output-available" && part.output && (
        <div className="mt-2">
          <WriteResult name={name} output={part.output} />
        </div>
      )}
      {part.state === "output-error" && <p className="mt-2 text-xs text-danger">{part.errorText}</p>}
    </div>
  );
}

function ReadChip({ part, name }: { part: ToolPart; name: string }) {
  const failed = part.state === "output-error";
  const done = part.state === "output-available";
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted" title={failed ? part.errorText : undefined}>
      {failed ? (
        <CircleAlert className="size-3.5 text-danger" />
      ) : done ? (
        <Check className="size-3.5" />
      ) : (
        <Loader2 className="size-3.5 animate-spin" />
      )}
      {READ_LABELS[name] ?? name}
      {failed && <span className="text-danger">failed: {part.errorText}</span>}
    </div>
  );
}

function readableError(error: Error): string {
  try {
    const parsed = JSON.parse(error.message) as { error?: string };
    if (parsed.error) return parsed.error;
  } catch {
    /* not JSON */
  }
  return error.message || "The assistant request failed.";
}

export function Assistant({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const [input, setInput] = useState("");
  const { messages, sendMessage, status, error, stop, setMessages, addToolApprovalResponse, clearError } = useChat({
    // After the admin answers every pending approval, continue the turn automatically.
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  });
  const busy = status === "submitted" || status === "streaming";
  const scroller = useRef<HTMLDivElement>(null);
  const finishedWrites = useRef(new Set<string>());

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, status]);

  // When a write completes, tell the pages behind the sidebar to refetch.
  useEffect(() => {
    let changed = false;
    for (const message of messages) {
      for (const part of message.parts) {
        if (!isToolUIPart(part)) continue;
        const tool = part as unknown as ToolPart;
        if (tool.state !== "output-available" || !WRITE_TOOLS.has(getToolName(part))) continue;
        if (!finishedWrites.current.has(tool.toolCallId)) {
          finishedWrites.current.add(tool.toolCallId);
          changed = true;
        }
      }
    }
    if (changed) notifyDataChanged();
  }, [messages]);

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    clearError();
    sendMessage({ text: trimmed });
    setInput("");
  };

  const awaitingApproval = messages.some((m) =>
    m.parts.some((p) => isToolUIPart(p) && (p as unknown as ToolPart).state === "approval-requested"),
  );

  return (
    <>
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Assistant</p>
          <p className="truncate text-[11px] text-muted">{me?.features.aiModel ?? ""} · writes always ask first</p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              stop();
              setMessages([]);
              clearError();
            }}
            className="rounded p-1.5 text-muted hover:bg-surface-2"
            aria-label="New conversation"
            title="New conversation"
          >
            <SquarePen className="size-4" />
          </button>
          <button type="button" onClick={onClose} className="rounded p-1.5 text-muted hover:bg-surface-2" aria-label="Close assistant">
            <X className="size-4" />
          </button>
        </div>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {me && !me.features.ai && (
          <p className="rounded-md border border-warn/50 px-3 py-2 text-sm text-warn">
            Set AI_GATEWAY_API_KEY on the panel service to enable the assistant.
          </p>
        )}

        {messages.length === 0 && me?.features.ai && (
          <div className="space-y-3 pt-4">
            <p className="text-sm text-muted">
              Ask about users, spend and balances, or have me draft config changes. Anything that writes shows you exactly what will happen and waits for approval.
            </p>
            <div className="space-y-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="block w-full rounded-md border border-border px-3 py-2 text-left text-sm hover:bg-surface-2"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((message) => (
          <div key={message.id} className={message.role === "user" ? "flex justify-end" : "space-y-2"}>
            {message.role === "user" ? (
              <div className="max-w-[85%] rounded-2xl rounded-br-md bg-surface-2 px-3 py-2 text-sm whitespace-pre-wrap">
                {message.parts.map((p) => (p.type === "text" ? p.text : "")).join("")}
              </div>
            ) : (
              message.parts.map((part, i) => {
                if (part.type === "text") {
                  return part.text.trim() ? (
                    <div key={i} className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                      {part.text}
                    </div>
                  ) : null;
                }
                if (isToolUIPart(part)) {
                  const name = getToolName(part);
                  const tool = part as unknown as ToolPart;
                  return WRITE_TOOLS.has(name) ? (
                    <WriteCard
                      key={tool.toolCallId}
                      part={tool}
                      name={name}
                      respond={(id, approved) => addToolApprovalResponse({ id, approved })}
                    />
                  ) : (
                    <ReadChip key={tool.toolCallId} part={tool} name={name} />
                  );
                }
                return null;
              })
            )}
          </div>
        ))}

        {status === "submitted" && (
          <div className="flex items-center gap-1.5 text-xs text-muted" role="status">
            <Loader2 className="size-3.5 animate-spin" /> Thinking
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-md border border-danger/50 px-3 py-2 text-sm text-danger">
            {readableError(error)}
          </p>
        )}
      </div>

      <form
        className="border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <div className="flex items-end gap-2 rounded-lg border border-border bg-bg p-2 focus-within:border-accent">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
            rows={2}
            placeholder={awaitingApproval ? "Approve or deny the pending action first" : "Ask or instruct…"}
            aria-label="Message the assistant"
            disabled={!me?.features.ai || awaitingApproval}
            className="min-h-10 flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-muted disabled:opacity-60"
          />
          {busy ? (
            <Button size="sm" onClick={() => stop()} aria-label="Stop">
              <Square className="size-3.5" />
            </Button>
          ) : (
            <Button size="sm" variant="primary" type="submit" disabled={!input.trim() || awaitingApproval} aria-label="Send">
              <SendHorizontal className="size-3.5" />
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
