"use client";

import { AlertTriangle, GitBranch, Paperclip, ThumbsDown, ThumbsUp } from "lucide-react";
import Link from "next/link";
import { Badge, Notice, Spinner } from "@/components/ui";
import { formatDate, useApi } from "@/lib/client";

/** Mirrors the JSON of GET /api/chats/[id] (see src/lib/chats.ts). */
export type ChatOwner = { id: string; name: string; email: string } | null;

export type ChatSummary = {
  conversationId: string;
  title: string;
  userId: string;
  user: ChatOwner;
  endpoint: string | null;
  model: string | null;
  messageCount: number;
  createdAt: string | null;
  updatedAt: string | null;
  archived: boolean;
  temporary: boolean;
};

type MessagePart = {
  kind: "text" | "think" | "tool" | "image" | "error" | "other";
  label?: string;
  text: string;
  truncated?: boolean;
};

type ChatMessage = {
  messageId: string;
  role: "user" | "assistant";
  sender: string;
  model: string | null;
  createdAt: string | null;
  parts: MessagePart[];
  files: string[];
  error: boolean;
  unfinished: boolean;
  tokenCount: number | null;
  feedback: string | null;
  branch: { index: number; of: number } | null;
};

export type ChatThread = {
  conversation: ChatSummary;
  messages: ChatMessage[];
  truncated: boolean;
  branched: boolean;
};

export function OwnerLabel({ summary }: { summary: Pick<ChatSummary, "user" | "userId"> }) {
  if (!summary.user) {
    return (
      <span className="text-muted" title={summary.userId}>
        Deleted account
      </span>
    );
  }
  return (
    <Link href={`/users/${summary.user.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
      {summary.user.name || summary.user.email}
    </Link>
  );
}

/**
 * Message bodies are user and model output. They are rendered as text nodes
 * with preserved whitespace: no HTML, no markdown, nothing is executed.
 */
function Part({ part }: { part: MessagePart }) {
  if (part.kind === "text") {
    return <div className="text-sm leading-relaxed break-words whitespace-pre-wrap">{part.text}</div>;
  }
  if (part.kind === "error") {
    return (
      <div className="flex gap-2 rounded-md border border-danger/50 px-3 py-2 text-sm text-danger">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 break-words whitespace-pre-wrap">{part.text}</div>
      </div>
    );
  }
  if (part.kind === "image") {
    return (
      <p className="text-xs text-muted">
        [{part.label ?? "Image"}: <span className="font-mono break-all">{part.text}</span>]
      </p>
    );
  }
  // Reasoning, tool calls and other machine parts start collapsed.
  return (
    <details className="rounded-md border border-border bg-surface-2/60">
      <summary className="cursor-pointer px-3 py-1.5 text-xs font-medium text-muted select-none">{part.label ?? part.kind}</summary>
      {part.text && (
        <pre className="max-h-80 overflow-auto border-t border-border px-3 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap">
          {part.text}
        </pre>
      )}
    </details>
  );
}

function Message({ message }: { message: ChatMessage }) {
  const byUser = message.role === "user";
  return (
    <article className={`rounded-lg border px-3.5 py-3 ${byUser ? "border-accent/40 bg-surface-2" : "border-border bg-surface"}`}>
      <header className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span className="font-semibold text-text">{message.sender}</span>
        <Badge tone={byUser ? "accent" : "neutral"}>{byUser ? "User" : "Assistant"}</Badge>
        {message.model && <span className="font-mono">{message.model}</span>}
        <span>{formatDate(message.createdAt, true)}</span>
        {message.tokenCount !== null && <span className="tabular">{message.tokenCount} tokens</span>}
        {message.branch && (
          <Badge tone="warn">
            <GitBranch className="size-3" aria-hidden />
            Alternative {message.branch.index} of {message.branch.of}
          </Badge>
        )}
        {message.error && <Badge tone="danger">Error</Badge>}
        {message.unfinished && <Badge tone="warn">Unfinished</Badge>}
        {message.feedback === "thumbsUp" && (
          <Badge tone="ok">
            <ThumbsUp className="size-3" aria-hidden /> Liked
          </Badge>
        )}
        {message.feedback === "thumbsDown" && (
          <Badge tone="danger">
            <ThumbsDown className="size-3" aria-hidden /> Disliked
          </Badge>
        )}
      </header>
      <div className="space-y-2">
        {message.parts.length ? (
          message.parts.map((part, i) => <Part key={i} part={part} />)
        ) : (
          <p className="text-sm text-muted">(empty message)</p>
        )}
        {message.files.length > 0 && (
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <Paperclip className="size-3.5" aria-hidden />
            {message.files.map((name, i) => (
              <span key={i} className="rounded border border-border px-1.5 py-0.5 font-mono break-all">
                {name}
              </span>
            ))}
          </p>
        )}
      </div>
    </article>
  );
}

/** Read-only view of one conversation. Loading it writes an audit line on the server. */
export function ChatThreadView({ conversationId, showTitle = false }: { conversationId: string; showTitle?: boolean }) {
  const { data, error, loading } = useApi<ChatThread>(`/api/chats/${encodeURIComponent(conversationId)}`);
  const ready = data && data.conversation.conversationId === conversationId ? data : null;

  if (error) return <Notice tone="danger" title="Could not load this conversation">{error}</Notice>;
  if (!ready || loading) return <Spinner label="Loading conversation" />;

  const c = ready.conversation;
  return (
    <div className="space-y-3">
      {showTitle && <h3 className="text-base font-semibold break-words">{c.title}</h3>}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <div className="min-w-0">
          <dt className="text-xs text-muted">Owner</dt>
          <dd className="truncate font-medium">
            <OwnerLabel summary={c} />
          </dd>
          {c.user && <dd className="truncate text-xs text-muted">{c.user.email}</dd>}
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Endpoint and model</dt>
          <dd className="truncate">{c.endpoint ?? "—"}</dd>
          <dd className="truncate font-mono text-xs text-muted">{c.model ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Messages</dt>
          <dd className="tabular">{c.messageCount}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Last activity</dt>
          <dd>{formatDate(c.updatedAt, true)}</dd>
        </div>
      </dl>

      {(c.archived || c.temporary) && (
        <div className="flex gap-2">
          {c.archived && <Badge>Archived</Badge>}
          {c.temporary && <Badge tone="warn">Temporary chat</Badge>}
        </div>
      )}
      {ready.branched && (
        <Notice tone="warn">
          This conversation has edited or regenerated messages. Every stored message is listed in the order it was
          written; ones marked “Alternative” replaced each other, so they are not consecutive turns.
        </Notice>
      )}
      {ready.truncated && (
        <Notice tone="warn">
          Only the first {ready.messages.length} of {c.messageCount} messages are shown.
        </Notice>
      )}

      {ready.messages.length ? (
        <div className="space-y-2.5">
          {ready.messages.map((m) => (
            <Message key={m.messageId} message={m} />
          ))}
        </div>
      ) : (
        <p className="rounded-md border border-border px-3 py-2 text-sm text-muted">This conversation has no stored messages.</p>
      )}
    </div>
  );
}
