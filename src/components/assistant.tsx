"use client";

import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { ArrowUp, Check, CircleAlert, KeyRound, Loader2, ShieldAlert, Square, SquarePen, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { APPROVAL_TOOLS, GATED_READS, READ_LABELS } from "@/lib/ai-tool-meta";
import { api, notifyDataChanged } from "@/lib/client";
import type { ConfigIssue } from "@/lib/config-schema";
import { formatUsd } from "@/lib/money";
import { criticalReason, isSecretKey } from "@/lib/stack-shared";
import { DiffView } from "./diff-view";
import { useMe } from "./shell";
import { Badge, Button, EmptyState, IconButton } from "./ui";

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

/** The round button in the corner of the composer. The pseudo-element widens its touch target. */
const SEND_CLASS =
  "pressable absolute right-1.5 bottom-1.5 grid size-7 place-items-center rounded-full before:absolute before:-inset-2 before:content-[''] disabled:cursor-not-allowed disabled:opacity-45";

/** The exact arguments of a write, set into its approval block. Scrolls inside itself, never cut. */
const WELL = "max-h-48 overflow-auto rounded-lg bg-surface p-2.5 font-mono text-xs leading-5 break-all";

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

  if (failed) return <p className="text-[13px] text-danger">Could not build the preview: {failed}</p>;
  if (!preview) return <p className="text-[13px] text-muted">Building diff…</p>;
  if (preview.error || preview.after === null) {
    return <p className="text-[13px] text-danger">This edit cannot be applied: {preview.error}</p>;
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
      {!preview.ok && <p className="text-[13px] text-danger">The result is not valid, so it cannot be approved.</p>}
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
      <ul tabIndex={0} aria-label="Variables to change" className={`${WELL} space-y-1`}>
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
              {critical && <span className="block font-sans break-normal text-warn">{critical}</span>}
            </li>
          );
        })}
      </ul>
      {hasSecrets && (
        <Button size="sm" variant="plain" className="-ml-2" aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? "Hide values" : "Show values before approving"}
        </Button>
      )}
    </div>
  );
}

function WriteResult({ name, output }: { name: string; output: Record<string, unknown> }) {
  if ((name === "createUser" || name === "resetUserPassword") && typeof output.temporaryPassword === "string") {
    return (
      <div className="mt-2.5 space-y-1.5 text-[13px]">
        <p>Temporary password (shown once, not shared with the model):</p>
        <code className="block rounded-lg bg-surface px-2.5 py-2 text-sm break-all select-all">
          {output.temporaryPassword}
        </code>
      </div>
    );
  }
  if (name === "editConfig") {
    return (
      <p className="mt-2 text-[13px]">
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

  const asking = part.state === "approval-requested";
  const status =
    part.state === "output-available"
      ? { icon: <Check className="size-3.5" strokeWidth={2.5} aria-hidden />, text: "Done", tone: "text-ok" }
      : part.state === "output-error"
        ? { icon: <CircleAlert className="size-3.5" aria-hidden />, text: "Failed", tone: "text-danger" }
        : part.state === "output-denied" || (part.state === "approval-responded" && part.approval?.approved === false)
          ? { icon: <X className="size-3.5" aria-hidden />, text: "Denied", tone: "text-muted" }
          : asking
            ? { icon: <ShieldAlert className="size-3.5" aria-hidden />, text: "Needs your approval", tone: "text-warn" }
            : { icon: <Loader2 className="size-3.5 animate-spin" aria-hidden />, text: "Working", tone: "text-muted" };

  return (
    <div className="rounded-xl bg-fill p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className={`flex items-center gap-1.5 text-xs font-medium ${status.tone}`}>
          {status.icon}
          {status.text}
        </p>
        {danger && asking && <Badge tone="danger">High impact</Badge>}
      </div>
      <p className="mt-1.5 text-[15px] leading-snug font-semibold tracking-[-0.01em] break-words">{title}</p>
      {/* Consequences are stated in the primary text color: this is what the admin is agreeing to. */}
      {detail && <p className="mt-1 text-[13px] break-words">{detail}</p>}
      {code && (
        <pre tabIndex={0} aria-label="Exact arguments" className={`mt-2.5 ${WELL} whitespace-pre-wrap`}>
          {code}
        </pre>
      )}
      {name === "setEnvVars" && (
        <div className="mt-2.5">
          <EnvUpdatePreview updates={(part.input?.updates ?? {}) as Record<string, string | null>} />
        </div>
      )}

      {name === "editConfig" && asking && (
        <div className="mt-2.5">
          <ConfigEditPreview edits={part.input?.edits ?? []} onReady={setPreviewOk} />
        </div>
      )}

      {asking && part.approval && (
        <div className="mt-3.5 flex justify-end gap-2">
          <Button onClick={() => respond(part.approval!.id, false)}>Deny</Button>
          <Button variant={danger ? "danger" : "primary"} disabled={!previewOk} onClick={() => respond(part.approval!.id, true)}>
            Approve
          </Button>
        </div>
      )}

      {part.state === "output-available" && part.output && <WriteResult name={name} output={part.output} />}
      {part.state === "output-error" && <p className="mt-2 text-[13px] break-words text-danger">{part.errorText}</p>}
    </div>
  );
}

function ReadChip({ part, name }: { part: ToolPart; name: string }) {
  const failed = part.state === "output-error";
  const done = part.state === "output-available";
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted">
      {failed ? (
        <CircleAlert className="size-3.5 shrink-0 text-danger" aria-hidden />
      ) : done ? (
        <Check className="size-3.5 shrink-0" aria-hidden />
      ) : (
        <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
      )}
      <span className="min-w-0 break-words">
        {READ_LABELS[name] ?? name}
        {failed && <span className="text-danger"> failed: {part.errorText}</span>}
      </span>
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

  const ready = me?.features.ai === true;

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border pr-2 pl-4">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Assistant</h2>
          {me?.features.aiModel && <span className="truncate font-mono text-xs text-muted">{me.features.aiModel}</span>}
        </div>
        <IconButton
          label="New conversation"
          onClick={() => {
            stop();
            setMessages([]);
            clearError();
          }}
        >
          <SquarePen aria-hidden />
        </IconButton>
        <IconButton label="Close assistant" onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {me && !ready && (
          <div className="grid h-full place-items-center">
            <EmptyState icon={KeyRound} title="The assistant is not set up">
              Set <code className="text-xs">AI_GATEWAY_API_KEY</code> on the panel service to enable it.
            </EmptyState>
          </div>
        )}

        {messages.length === 0 && ready && (
          <div className="space-y-5">
            <p className="text-sm text-muted">
              Ask about users, spend and balances, or have me draft config changes. Anything that writes shows you exactly what will happen
              and waits for your approval.
            </p>
            <div>
              <p className="mb-1.5 px-1 text-xs font-medium text-muted">Try asking</p>
              <ul className="divide-y divide-border overflow-hidden rounded-xl bg-fill">
                {SUGGESTIONS.map((s) => (
                  <li key={s}>
                    <button
                      type="button"
                      onClick={() => send(s)}
                      className="block min-h-10 w-full px-3 py-2 text-left text-sm transition-colors hover:bg-fill pointer-coarse:min-h-11"
                    >
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {messages.map((message) => (
          <div key={message.id} className={message.role === "user" ? "flex justify-end" : "space-y-2.5"}>
            {message.role === "user" ? (
              <div className="max-w-[85%] rounded-[18px] bg-accent/12 px-3.5 py-2 text-sm break-words whitespace-pre-wrap">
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
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> Thinking
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-danger/12 px-3 py-2 text-[13px] break-words text-danger">
            {readableError(error)}
          </p>
        )}
      </div>

      <form
        className="shrink-0 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        {/* The field grows with its content; the send button stays in its lower corner. */}
        <div className="relative">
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
            disabled={!ready || awaitingApproval}
            className="block field-sizing-content max-h-40 min-h-10 w-full resize-none rounded-[20px] bg-fill py-2.5 pr-12 pl-3.5 text-sm leading-5 transition-colors placeholder:text-muted hover:bg-fill-strong focus:bg-fill disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-fill max-md:text-base"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => stop()}
              aria-label="Stop"
              title="Stop"
              className={`${SEND_CLASS} bg-fill-strong text-text`}
            >
              <Square className="size-3 fill-current" aria-hidden />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() || awaitingApproval}
              aria-label="Send"
              title="Send"
              className={`${SEND_CLASS} bg-accent-fill text-accent-fg hover:brightness-110 disabled:hover:brightness-100`}
            >
              <ArrowUp className="size-4" strokeWidth={2.5} aria-hidden />
            </button>
          )}
        </div>
      </form>
    </>
  );
}
