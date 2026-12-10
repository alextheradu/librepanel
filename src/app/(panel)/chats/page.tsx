"use client";

import { ChevronLeft, MessagesSquare, Trash2, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { ChatThreadView, OwnerLabel, type ChatOwner, type ChatSummary } from "@/components/chat-thread";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Notice, PageHeader, SearchInput, Spinner } from "@/components/ui";
import { api, formatDate, useApi } from "@/lib/client";

type ChatList = {
  conversations: ChatSummary[];
  total: number;
  limit: number;
  skip: number;
  user: ChatOwner;
};

const PAGE_SIZE = 25;

/** The time for today, the day for this year, the full date before that. */
function shortDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString(
    undefined,
    date.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" },
  );
}

function Chats() {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // Both live in the URL so a user's chats, or one conversation, can be linked to.
  const userId = params.get("user") ?? "";
  const openId = params.get("c") ?? "";

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);
  const [deleting, setDeleting] = useState<{ conversationId: string; title: string; messageCount: number | null } | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setSkip(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // A newly opened conversation starts at its top, also when the page was scrolled past it.
  useEffect(() => {
    const pane = threadRef.current;
    if (openId && pane && pane.getBoundingClientRect().top < 56) pane.scrollIntoView({ block: "start" });
  }, [openId]);

  const query = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(skip) });
  if (userId) query.set("user", userId);
  if (search) query.set("search", search);
  const { data, error, loading, reload } = useApi<ChatList>(`/api/chats?${query}`);

  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openRow = data?.conversations.find((c) => c.conversationId === openId) ?? null;

  // Where the list scrolls inside itself, keep the open conversation's row in sight.
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector('[aria-current="true"]')?.closest("li");
    if (!list || !row) return;
    const outer = list.getBoundingClientRect();
    const inner = row.getBoundingClientRect();
    if (inner.top < outer.top) list.scrollTop -= outer.top - inner.top;
    else if (inner.bottom > outer.bottom) list.scrollTop += inner.bottom - outer.bottom;
  }, [openId, data]);

  return (
    <>
      <PageHeader title="Chats" description="Every conversation stored by LibreChat, across all users. Read-only, apart from deleting a conversation." />

      <div className="mb-6 space-y-2">
        <Notice>Opening a conversation is recorded in the panel’s audit log with your account and the owner’s.</Notice>
        {userId && (
          <Notice
            tone="accent"
            action={
              <Button
                size="sm"
                onClick={() => {
                  setSkip(0);
                  setParams({ user: null });
                }}
              >
                <X aria-hidden /> Show all users
              </Button>
            }
          >
            Showing only the chats of{" "}
            <span className="font-medium text-text">{data?.user?.name || data?.user?.email || "this user"}</span>
            {data?.user?.email && data.user.name ? ` (${data.user.email})` : ""}.
          </Notice>
        )}
      </div>

      {/* Wide screens: the list with the open conversation beside it. Narrow screens: one at a time. */}
      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start">
        <Card
          flush
          className={`lg:sticky lg:top-14 ${openId ? "max-lg:hidden" : ""}`}
          title={data ? `${data.total} conversation${data.total === 1 ? "" : "s"}` : "Conversations"}
        >
          <div className="border-b border-border p-2">
            <SearchInput
              placeholder="Search titles"
              aria-label="Search conversation titles"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          {error && (
            <div className="p-3">
              <Notice tone="danger" title="Could not load conversations">{error}</Notice>
            </div>
          )}
          {loading && !data && <Spinner />}
          {data && data.conversations.length > 0 && (
            <ul ref={listRef} className="inset-rows overflow-y-auto lg:max-h-[calc(100dvh-13.5rem)]">
              {data.conversations.map((c) => {
                const active = c.conversationId === openId;
                return (
                  <li key={c.conversationId}>
                    <div
                      onClick={() => setParams({ c: c.conversationId })}
                      className={`flex cursor-pointer gap-1 py-2.5 pr-2 pl-4 transition-colors ${active ? "bg-fill" : "hover:bg-fill/40"} ${
                        loading ? "opacity-60" : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          aria-current={active ? "true" : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            setParams({ c: c.conversationId });
                          }}
                          className="block max-w-full truncate rounded-sm text-left text-sm font-medium"
                        >
                          {c.title}
                        </button>
                        <div className="mt-0.5 flex min-w-0 items-baseline gap-1.5 text-[13px]">
                          <span className="max-w-full shrink-0 truncate">
                            <OwnerLabel summary={c} />
                          </span>
                          {c.user?.name && <span className="truncate text-xs text-muted">{c.user.email}</span>}
                        </div>
                        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
                          <span className="tabular shrink-0">
                            {c.messageCount} message{c.messageCount === 1 ? "" : "s"}
                          </span>
                          {c.model && <span className="max-w-full truncate font-mono">{c.model}</span>}
                          {c.archived && <Badge>Archived</Badge>}
                          {c.temporary && <Badge tone="warn">Temporary</Badge>}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end justify-between gap-1">
                        <time dateTime={c.updatedAt ?? undefined} title={formatDate(c.updatedAt, true)} className="tabular pt-0.5 pr-2 text-xs text-muted">
                          {shortDate(c.updatedAt)}
                        </time>
                        <IconButton
                          label={`Delete conversation ${c.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleting({ conversationId: c.conversationId, title: c.title, messageCount: c.messageCount });
                          }}
                        >
                          <Trash2 />
                        </IconButton>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {data && !data.conversations.length && (
            <EmptyState icon={MessagesSquare} title={search || userId ? "No conversations match" : "No conversations yet"}>
              {search || userId ? "Try another title, or show all users." : "Conversations appear here once someone chats in LibreChat."}
            </EmptyState>
          )}
          {data && data.total > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-2 border-t border-border py-2 pr-2 pl-4 text-xs text-muted">
              <span className="tabular">
                {skip + 1}–{Math.min(skip + PAGE_SIZE, data.total)} of {data.total}
              </span>
              <div className="flex gap-2">
                <Button size="sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>Previous</Button>
                <Button size="sm" disabled={skip + PAGE_SIZE >= data.total} onClick={() => setSkip(skip + PAGE_SIZE)}>Next</Button>
              </div>
            </div>
          )}
        </Card>

        <div ref={threadRef} className={`min-w-0 scroll-mt-14 ${openId ? "" : "max-lg:hidden"}`}>
          {openId ? (
            <>
              <div className="mb-3 -ml-2 lg:hidden">
                <Button variant="plain" onClick={() => setParams({ c: null })}>
                  <ChevronLeft aria-hidden /> Conversations
                </Button>
              </div>
              <ChatThreadView
                key={openId}
                conversationId={openId}
                title={openRow?.title}
                actions={
                  <IconButton
                    tone="danger"
                    label="Delete conversation"
                    onClick={() =>
                      setDeleting({ conversationId: openId, title: openRow?.title ?? "this conversation", messageCount: openRow?.messageCount ?? null })
                    }
                  >
                    <Trash2 />
                  </IconButton>
                }
              />
            </>
          ) : (
            <Card flush title="Conversation">
              <EmptyState icon={MessagesSquare} title="No conversation selected">
                Choose one from the list to read it here.
              </EmptyState>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this conversation?"
        confirmLabel="Delete conversation"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          await api(`/api/chats/${encodeURIComponent(deleting.conversationId)}`, { method: "DELETE" });
          toast("Conversation deleted");
          if (openId === deleting.conversationId) setParams({ c: null });
          reload();
        }}
      >
        <p>
          <span className="font-medium">{deleting?.title}</span>
          {deleting?.messageCount !== null && deleting?.messageCount !== undefined
            ? ` and its ${deleting.messageCount} message${deleting.messageCount === 1 ? "" : "s"}`
            : " and its messages"}{" "}
          will be removed from the database for good, along with its share links.
        </p>
        <p className="text-muted">
          The owner is not told. Uploaded files stay, and LibreChat’s search may list the title until it next refreshes its index.
        </p>
      </ConfirmDialog>
    </>
  );
}

export default function ChatsPage() {
  // useSearchParams needs a Suspense boundary so the rest of the shell can prerender.
  return (
    <Suspense fallback={<Spinner />}>
      <Chats />
    </Suspense>
  );
}
