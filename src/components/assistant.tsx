"use client";

import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { Check, CircleAlert, Loader2, SendHorizontal, ShieldAlert, Square, SquarePen, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { APPROVAL_TOOLS, GATED_READS, READ_LABELS } from "@/lib/ai-tool-meta";
import { api, notifyDataChanged } from "@/lib/client";
import type { ConfigIssue } from "@/lib/config-schema";
import { formatUsd } from "@/lib/money";
import { criticalReason, isSecretKey } from "@/lib/stack-shared";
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

const WRITE_TOOLS: ReadonlySet<string> = new Set(APPROVAL_TOOLS);

const SUGGESTIONS = [
  "Who spent the most in the last 7 days?",
  "Is every service of the stack running?",
  "Add $5 to bob@example.com",
  "Which models can users pick right now?",
];

/** Plain-language statement of what a write will do, built from the exact arguments being approved. */
function describeWrite(
  name: string,
  input: Record<string, unknown>,
): {
  title: string;
  detail?: string;
  /** Exact arguments, shown in full (scrollable, never cut) so nothing can hide past a length limit. */
  code?: string;
  danger?: boolean;
} {
  const email = String(input.email ?? "?");
  switch (name) {
    case "setBalance":
      return { title: `Set balance of ${email} to ${formatUsd(Number(input.usd ?? 0))}`, detail: "Overwrites the current balance." };
    case "createUser":
      return {
        title: `Create user ${email}`,
        detail: `${input.name ? `Name ${String(input.name)}. ` : ""}${input.username ? `Username ${String(input.username)}. ` : ""}Role USER, email verified. A temporary password is generated and shown here.`,
      };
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
    case "adjustBalance": {
      const delta = Number(input.deltaUsd ?? 0);
      return {
        title: `${delta >= 0 ? "Add" : "Subtract"} ${formatUsd(Math.abs(delta))} ${delta >= 0 ? "to" : "from"} the balance of ${email}`,
        detail: "Recorded in their transaction history. A balance cannot go below zero.",
      };
    }
    case "updateUserProfile": {
      const changes = [
        input.name !== undefined && `name → ${String(input.name)}`,
        input.username !== undefined && `username → ${String(input.username)}`,
        input.newEmail !== undefined && `email → ${String(input.newEmail)}`,
        input.emailVerified !== undefined && `email verified → ${input.emailVerified ? "yes" : "no"}`,
      ].filter(Boolean);
      return { title: `Edit the profile of ${email}`, detail: changes.join(" · ") || "No fields given." };
    }
    case "setUserRole":
      return input.role === "ADMIN"
        ? { title: `Make ${email} an admin`, detail: "Full admin rights in LibreChat and access to this panel, including secrets and the database.", danger: true }
        : { title: `Change ${email} to a normal user`, detail: "They lose access to this panel and to admin features in LibreChat." };
    case "resetUserPassword":
      return { title: `Reset the password of ${email}`, detail: "A temporary password is generated and shown here. They are signed out everywhere." };
    case "signOutUser":
      return { title: `Sign ${email} out everywhere`, detail: "Deletes their saved sessions. An open browser keeps working for up to about 15 minutes." };
    case "resetTwoFactor":
      return { title: `Turn off two-factor sign-in for ${email}`, detail: "Removes their authenticator secret and backup codes.", danger: true };
    case "editConfig":
      return { title: "Edit librechat.yaml", detail: String(input.summary ?? "") };
    case "addModels":
    case "removeModels": {
      const models = Array.isArray(input.models) ? input.models.map(String) : [];
      return {
        title: `${name === "addModels" ? "Add" : "Remove"} ${models.length} model${models.length === 1 ? "" : "s"} ${name === "addModels" ? "to" : "from"} endpoint ${String(input.endpoint ?? "?")}`,
        detail: `${models.join(", ")} · librechat.yaml is backed up first. Restart LibreChat to apply.`,
      };
    }
    case "redeploy":
      return {
        title: "Redeploy the stack",
        detail: `${String(input.reason ?? "")} · Services whose settings changed are recreated; this panel may restart.`,
        danger: true,
      };
    case "restartService":
      return {
        title: `Restart the ${String(input.service ?? "?")} service`,
        detail:
          input.service === "admin-panel"
            ? "This panel goes away for a few seconds."
            : "It is unavailable for a few seconds and anything in progress is interrupted.",
        danger: true,
      };
    case "setEnvVars":
      return { title: "Change stack environment variables", detail: "Takes effect after a redeploy.", danger: true };
    case "getDeploymentLog":
      return {
        title: "Send the latest deploy log to the AI model",
        detail: "Build output can include settings printed during the build.",
      };
    case "getServiceLog":
      return {
        title: `Send the latest log lines of ${String(input.service ?? "?")} to the AI model`,
        detail: "Logs can contain user emails or message content.",
      };
    case "readConversation":
      return {
        title: "Send a user's conversation to the AI model",
        detail: `Conversation ${String(input.conversationId ?? "?")}. The whole chat is shared with the model provider, and the view is logged.`,
      };
    case "deleteConversation":
      return { title: "Delete a conversation permanently", detail: `Conversation ${String(input.conversationId ?? "?")} and all its messages.`, danger: true };
    case "findDocuments":
      return {
        title: `Send documents from the ${String(input.collection ?? "?")} collection to the AI model`,
        detail: `Up to ${String(input.limit ?? 5)} documents. Credentials are masked; other private data is not.`,
        code: `filter: ${String(input.filter ?? "{}")}${input.sort ? `\nsort: ${String(input.sort)}` : ""}`,
      };
    case "updateDocument":
      return {
        title: `Edit a document in ${String(input.collection ?? "?")}`,
        detail: `_id ${String(input.id ?? "?")}. These fields are set to exactly the values below; this bypasses LibreChat's own checks.`,
        code: JSON.stringify(input.set ?? {}, null, 2),
        danger: true,
      };
    case "deleteDocument":
      return {
        title: `Delete a document from ${String(input.collection ?? "?")}`,
        detail: `_id ${String(input.id ?? "?")}. Cannot be undone and bypasses LibreChat's own cleanup.`,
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

/** Every variable the assistant wants to write. Secret values start hidden but can be checked before approving. */
function EnvUpdatePreview({ updates }: { updates: Record<string, string | null> }) {
  const [shown, setShown] = useState(false);
  const entries = Object.entries(updates);
  const hasSecrets = entries.some(([key, value]) => value !== null && isSecretKey(key, value));
  return (
    <div className="space-y-1.5">
      <ul className="max-h-48 space-y-1 overflow-auto rounded-md border border-border bg-surface p-2 font-mono text-xs">
        {entries.map(([key, value]) => {
          const secret = value !== null && isSecretKey(key, value);
          const critical = criticalReason(key);
          return (
            <li key={key} className="break-all">
              {value === null ? (
                <span className="text-danger">remove {key}</span>
              ) : (
                <>
                  {key} = {secret && !shown ? `•••••• (${value.length} characters)` : value}
                </>
              )}
              {critical && <span className="mt-0.5 block font-sans text-warn">{critical}</span>}
            </li>
          );
        })}
      </ul>
      {hasSecrets && (
        <button type="button" onClick={() => setShown(!shown)} className="text-xs text-accent hover:underline">
          {shown ? "Hide values" : "Show values before approving"}
        </button>
      )}
    </div>
  );
}

function WriteResult({ name, output }: { name: string; output: Record<string, unknown> }) {
  if ((name === "createUser" || name === "resetUserPassword") && typeof output.temporaryPassword === "string") {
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
        {output.saved ? `Saved. Backup: ${String(output.backup ?? "none")}. Restart LibreChat to apply.` : "No change was needed."}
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
  const { title, detail, code, danger } = describeWrite(name, part.input ?? {});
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
      {code && (
        <pre className="mt-2 max-h-48 overflow-auto rounded-md border border-border bg-surface p-2 font-mono text-xs break-all whitespace-pre-wrap">
          {code}
        </pre>
      )}
      {name === "setEnvVars" && (
        <div className="mt-2">
          <EnvUpdatePreview updates={(part.input?.updates ?? {}) as Record<string, string | null>} />
        </div>
      )}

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
        const toolName = getToolName(part);
        if (tool.state !== "output-available" || !WRITE_TOOLS.has(toolName) || GATED_READS.has(toolName)) continue;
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
