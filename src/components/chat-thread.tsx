"use client";

import { GitBranch, MessageSquareOff, Paperclip, ThumbsDown, ThumbsUp, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Badge, Card, EmptyState, Notice, Spinner } from "@/components/ui";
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

type Segment = { code: false; text: string } | { code: true; lang: string; text: string };

/** Splits a message at its ``` fences so code can sit in a block of its own. */
function splitCode(text: string): Segment[] {
  const pieces = text.split("```");
  if (pieces.length < 2) return [{ code: false, text }];
  const out: Segment[] = [];
  const prose = (value: string) => {
    const last = out[out.length - 1];
    if (last && !last.code) last.text += value;
    else out.push({ code: false, text: value });
  };
  pieces.forEach((piece, i) => {
    const newline = piece.indexOf("\n");
    if (i % 2 === 0) prose(piece);
    else if (newline === -1) prose(`\`\`\`${piece}${i < pieces.length - 1 ? "```" : ""}`);
    else out.push({ code: true, lang: piece.slice(0, newline).trim(), text: piece.slice(newline + 1).replace(/\n$/, "") });
  });
  if (!out.some((s) => s.code)) return [{ code: false, text }];
  // The blank lines around a fence are replaced by the spacing between blocks.
  return out
    .map((s) => (s.code ? s : { code: false as const, text: s.text.replace(/^\n+|\n+$/g, "") }))
    .filter((s) => s.code || s.text !== "");
}

/**
 * Message bodies are user and model output. They are rendered as text nodes
 * with preserved whitespace: no HTML, no markdown, nothing is executed. Fenced
 * code is only moved into a monospace block that scrolls inside itself.
 */
function Part({ part }: { part: MessagePart }) {
  if (part.kind === "text") {
    return (
      <>
        {splitCode(part.text).map((segment, i) =>
          segment.code ? (
            <div key={i} className="overflow-hidden rounded-lg bg-fill">
              {segment.lang && <div className="px-3 pt-2 font-mono text-[11px] leading-4 text-muted">{segment.lang}</div>}
              <pre className="max-h-96 overflow-auto px-3 py-2 font-mono text-xs leading-5 whitespace-pre">
                {segment.text}
              </pre>
            </div>
          ) : (
            <div key={i} className="text-sm leading-relaxed break-words whitespace-pre-wrap">
              {segment.text}
            </div>
          ),
        )}
      </>
    );
  }
  if (part.kind === "error") {
    return (
      <div className="flex gap-2 rounded-lg bg-danger/12 px-3 py-2 text-[13px] text-danger">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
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
    <details className="overflow-hidden rounded-lg bg-fill">
      <summary className="cursor-pointer px-3 py-1.5 text-xs font-medium text-muted select-none hover:text-text">{part.label ?? part.kind}</summary>
      {part.text && (
        <pre className="max-h-80 overflow-auto border-t border-border px-3 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap">
          {part.text}
        </pre>
      )}
    </details>
  );
}

/** The user's side sits right in a tinted bubble; the assistant's sits left on the surface. */
function Message({ message }: { message: ChatMessage }) {
  const byUser = message.role === "user";
  return (
    <article className={`flex flex-col ${byUser ? "items-end" : "items-start"}`}>
      <header className={`mb-1 flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted ${byUser ? "justify-end" : ""}`}>
        <span className="font-medium text-text">{message.sender}</span>
        <span className="sr-only">{byUser ? "(user)" : "(assistant)"}</span>
        {message.model && <span className="font-mono break-all">{message.model}</span>}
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
      <div className={`min-w-0 space-y-2 ${byUser ? "max-w-[min(85%,44rem)] rounded-xl bg-accent/12 px-3.5 py-2.5" : "w-full"}`}>
        {message.parts.length ? (
          message.parts.map((part, i) => <Part key={i} part={part} />)
        ) : (
          <p className="text-sm text-muted">(empty message)</p>
        )}
        {message.files.length > 0 && (
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <Paperclip className="size-3.5 shrink-0" aria-hidden />
            {message.files.map((name, i) => (
              <span key={i} title={name} className="max-w-full truncate rounded-full bg-fill px-2 py-0.5 font-mono">
                {name}
              </span>
            ))}
          </p>
        )}
      </div>
    </article>
  );
}

/**
 * Read-only view of one conversation. Loading it writes an audit line on the server.
 * `title` is what to call it until the conversation itself has loaded; `actions`
 * sit at the end of the strip that says whose conversation it is.
 */
export function ChatThreadView({
  conversationId,
  title = "Conversation",
  actions,
}: {
  conversationId: string;
  title?: string;
  actions?: React.ReactNode;
}) {
  const { data, error, loading } = useApi<ChatThread>(`/api/chats/${encodeURIComponent(conversationId)}`);
  const ready = data && data.conversation.conversationId === conversationId ? data : null;

  if (error || !ready || loading) {
    return (
      <Card flush title={<span className="break-words">{title}</span>}>
        {actions && <div className="flex justify-end border-b border-border px-2.5 py-2">{actions}</div>}
        {error ? (
          <div className="p-3">
            <Notice tone="danger" title="Could not load this conversation">{error}</Notice>
          </div>
        ) : (
          <Spinner label="Loading conversation" />
        )}
      </Card>
    );
  }

  const c = ready.conversation;
  return (
    <Card
      flush
      title={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 break-words">{c.title}</span>
          {c.archived && <Badge>Archived</Badge>}
          {c.temporary && <Badge tone="warn">Temporary chat</Badge>}
        </span>
      }
    >
      <div className="flex items-center gap-3 border-b border-border py-2.5 pr-2.5 pl-4">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            <span className="font-medium">
              <OwnerLabel summary={c} />
            </span>
            {c.user?.name && <span className="text-[13px] text-muted"> {c.user.email}</span>}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {c.endpoint ? `${c.endpoint} · ` : ""}
            {c.model && (
              <>
                <span className="font-mono break-all">{c.model}</span>
                {" · "}
              </>
            )}
            <span className="tabular">
              {c.messageCount} message{c.messageCount === 1 ? "" : "s"}
            </span>
            {" · "}last active {formatDate(c.updatedAt, true)}
          </p>
        </div>
        {actions}
      </div>

      <div className="space-y-4 p-4">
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
          <div className="space-y-5">
            {ready.messages.map((m) => (
              <Message key={m.messageId} message={m} />
            ))}
          </div>
        ) : (
          <EmptyState icon={MessageSquareOff} title="No stored messages">
            None of this conversation’s messages are in the database.
          </EmptyState>
        )}
      </div>
    </Card>
  );
}
