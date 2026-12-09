"use client";

import { Trash2, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ChatThreadView, OwnerLabel, type ChatOwner, type ChatSummary } from "@/components/chat-thread";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, ConfirmDialog, Input, Modal, Notice, PageHeader, Spinner, Table, Td, Th } from "@/components/ui";
import { api, formatDate, useApi } from "@/lib/client";

type ChatList = {
  conversations: ChatSummary[];
  total: number;
  limit: number;
  skip: number;
  user: ChatOwner;
};

const PAGE_SIZE = 25;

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

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setSkip(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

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

  return (
    <>
      <PageHeader title="Chats" description="Every conversation stored by LibreChat, across all users. Read-only, apart from deleting a conversation." />

      <div className="mb-4 space-y-3">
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
                <X className="size-3.5" aria-hidden /> Show all users
              </Button>
            }
          >
            Showing only the chats of{" "}
            <span className="font-medium text-text">{data?.user?.name || data?.user?.email || "this user"}</span>
            {data?.user?.email && data.user.name ? ` (${data.user.email})` : ""}.
          </Notice>
        )}
      </div>

      <Card
        flush
        title={data ? `${data.total} conversation${data.total === 1 ? "" : "s"}` : "Conversations"}
        actions={
          <div className="w-72 max-w-full">
            <Input
              type="search"
              placeholder="Search titles"
              aria-label="Search conversation titles"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
        }
      >
        {error && (
          <div className="p-4">
            <Notice tone="danger" title="Could not load conversations">{error}</Notice>
          </div>
        )}
        {loading && !data && <Spinner />}
        {data && (
          <Table
            head={
              <>
                <Th>Conversation</Th>
                <Th>User</Th>
                <Th>Endpoint and model</Th>
                <Th align="right">Messages</Th>
                <Th>Last activity</Th>
                <Th align="right">Action</Th>
              </>
            }
          >
            {data.conversations.map((c) => (
              <tr
                key={c.conversationId}
                onClick={() => setParams({ c: c.conversationId })}
                className={`cursor-pointer hover:bg-surface-2/60 ${loading ? "opacity-60" : ""}`}
              >
                <Td className="max-w-[22rem]">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setParams({ c: c.conversationId });
                    }}
                    className="block max-w-full truncate text-left font-medium hover:underline"
                  >
                    {c.title}
                  </button>
                  {(c.archived || c.temporary) && (
                    <div className="mt-1 flex gap-1.5">
                      {c.archived && <Badge>Archived</Badge>}
                      {c.temporary && <Badge tone="warn">Temporary</Badge>}
                    </div>
                  )}
                </Td>
                <Td>
                  <div className="max-w-[14rem] truncate">
                    <OwnerLabel summary={c} />
                  </div>
                  {c.user && <div className="max-w-[14rem] truncate text-xs text-muted">{c.user.email}</div>}
                </Td>
                <Td className="text-xs">
                  <div>{c.endpoint ?? "—"}</div>
                  <div className="max-w-[14rem] truncate font-mono text-muted">{c.model ?? ""}</div>
                </Td>
                <Td align="right">{c.messageCount}</Td>
                <Td className="text-xs whitespace-nowrap text-muted">{formatDate(c.updatedAt, true)}</Td>
                <Td align="right">
                  <button
                    type="button"
                    aria-label={`Delete conversation ${c.title}`}
                    title="Delete conversation"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleting({ conversationId: c.conversationId, title: c.title, messageCount: c.messageCount });
                    }}
                    className="rounded p-1.5 text-muted hover:bg-surface-2 hover:text-danger"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </Td>
              </tr>
            ))}
            {!data.conversations.length && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">
                  {search || userId ? "No conversations match." : "No conversations yet."}
                </td>
              </tr>
            )}
          </Table>
        )}
        {data && data.total > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted">
            <span>
              {skip + 1}–{Math.min(skip + PAGE_SIZE, data.total)} of {data.total}
            </span>
            <div className="flex gap-2">
              <Button size="sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>Previous</Button>
              <Button size="sm" disabled={skip + PAGE_SIZE >= data.total} onClick={() => setSkip(skip + PAGE_SIZE)}>Next</Button>
            </div>
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(openId)}
        onClose={() => setParams({ c: null })}
        title={openRow?.title ?? "Conversation"}
        size="xl"
        footer={
          <>
            <Button
              variant="danger"
              onClick={() =>
                setDeleting({ conversationId: openId, title: openRow?.title ?? "this conversation", messageCount: openRow?.messageCount ?? null })
              }
            >
              <Trash2 className="size-4" aria-hidden /> Delete conversation
            </Button>
            <Button onClick={() => setParams({ c: null })}>Close</Button>
          </>
        }
      >
        {openId && <ChatThreadView key={openId} conversationId={openId} showTitle={!openRow} />}
      </Modal>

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
