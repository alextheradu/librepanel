"use client";

import { ArrowLeft, CornerDownLeft, Search, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useApi } from "@/lib/client";
import { formatCredits } from "@/lib/money";
import { useMe } from "./shell";
import { useUserActions, type ActionUser } from "./user-actions";

export type PaletteLink = { href: string; label: string; icon: LucideIcon };

type Item = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  /** Extra words that should match this item when typed. */
  keywords?: string;
  danger?: boolean;
  /** Opens a second step instead of closing the palette. */
  keepOpen?: boolean;
  run: () => void;
};

const OPEN_EVENT = "librepanel:open-palette";

/** Lets any page open the palette, e.g. a "find a user" quick action. */
export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const matches = (item: Item, words: string[]) => {
  const haystack = `${item.label} ${item.hint ?? ""} ${item.keywords ?? ""}`.toLowerCase();
  return words.every((w) => haystack.includes(w));
};

/**
 * Cmd/Ctrl+K: jump to a page, run an action, or find a user and act on them.
 * It only opens the same confirmation dialogs the pages use; nothing is
 * written from the palette itself.
 */
export function CommandPalette({
  open,
  onOpenChange,
  nav,
  onToggleAssistant,
  onSignOut,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nav: PaletteLink[];
  onToggleAssistant: () => void;
  onSignOut: () => void;
}) {
  const router = useRouter();
  const me = useMe();
  const actions = useUserActions();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [userQuery, setUserQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [scope, setScope] = useState<ActionUser | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    const onOpen = () => onOpenChange(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [open, onOpenChange]);

  // User search runs on the server so it works past the first page of users.
  useEffect(() => {
    const timer = setTimeout(() => setUserQuery(query.trim()), 180);
    return () => clearTimeout(timer);
  }, [query]);

  const searchUsers = open && !scope && userQuery.length >= 2;
  const { data: found } = useApi<{ users: ActionUser[] }>(
    searchUsers ? `/api/users?limit=8&search=${encodeURIComponent(userQuery)}` : null,
  );

  const close = () => {
    onOpenChange(false);
    setQuery("");
    setScope(null);
    setSelected(0);
  };
  const go = (href: string) => () => router.push(href);

  let items: Item[];
  if (scope) {
    const u = scope;
    const isSelf = u.id === me?.id;
    const act = (type: Parameters<typeof actions.open>[0]["type"]) => () => {
      if (type !== "create") actions.open({ type, user: u });
    };
    const group = u.email;
    items = [
      { id: "open", group, label: "Open user page", run: go(`/users/${u.id}`) },
      {
        id: "balance",
        group,
        label: "Add, subtract or set balance",
        hint: u.tokenCredits === null ? "no balance yet" : formatCredits(u.tokenCredits),
        keywords: "credits money top up",
        run: act("balance"),
      },
      { id: "chats", group, label: "View chats", keywords: "conversations logs messages", run: go(`/chats?user=${u.id}`) },
      { id: "password", group, label: "Reset password", run: act("password") },
      { id: "signout", group, label: "Sign out everywhere", keywords: "sessions logout", run: act("signout") },
      { id: "profile", group, label: "Edit profile", keywords: "name email username verify", run: act("profile") },
      ...(u.twoFactorEnabled ? [{ id: "2fa", group, label: "Turn off two-factor sign-in", keywords: "2fa totp", run: act("reset2fa") }] : []),
      ...(isSelf
        ? []
        : [
            u.ban?.active
              ? { id: "unban", group, label: "Lift ban", run: act("unban") }
              : { id: "ban", group, label: "Ban", danger: true, keywords: "block disable", run: act("ban") },
            { id: "role", group, label: u.role === "ADMIN" ? "Remove admin role" : "Make admin", run: act("role") },
            { id: "delete", group, label: "Delete user", danger: true, run: act("delete") },
          ]),
    ];
  } else {
    items = [
      ...nav.map((n) => ({ id: `nav:${n.href}`, group: "Go to", label: n.label, keywords: "page open", run: go(n.href) })),
      { id: "new-user", group: "Actions", label: "New user", keywords: "create add account invite", run: () => actions.open({ type: "create" }) },
      { id: "add-model", group: "Actions", label: "Add a model", keywords: "endpoint provider", run: go("/models") },
      { id: "restart", group: "Actions", label: "Restart LibreChat", hint: "applies config changes", keywords: "reload service container", run: go("/stack") },
      { id: "redeploy", group: "Actions", label: "Redeploy the stack", hint: "applies env changes", keywords: "deploy dokploy", run: go("/stack") },
      { id: "env", group: "Actions", label: "Edit environment variables", keywords: "env secret key", run: go("/stack") },
      { id: "balance-settings", group: "Actions", label: "Balance and sign-up settings", keywords: "registration start balance refill", run: go("/settings") },
      { id: "bans", group: "Actions", label: "See who is banned", keywords: "bans unban", run: go("/users") },
      { id: "assistant", group: "Actions", label: "Open or close the assistant", keywords: "ai chat", run: onToggleAssistant },
      { id: "signout-me", group: "Actions", label: "Sign out of LibrePanel", keywords: "logout", run: onSignOut },
    ];
  }

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = items.filter((item) => matches(item, words));
  if (!scope && searchUsers && found) {
    for (const u of found.users) {
      visible.push({
        id: `user:${u.id}`,
        group: "Users",
        label: u.name || u.username || u.email,
        hint: u.email,
        keepOpen: true,
        run: () => {
          setScope(u);
          setQuery("");
          setSelected(0);
        },
      });
    }
  }

  const index = visible.length ? Math.min(selected, visible.length - 1) : -1;

  const runItem = (item: Item) => {
    if (!item.keepOpen) close();
    item.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!visible.length) return;
      const next = (index + (e.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length;
      setSelected(next);
      listRef.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (index >= 0) runItem(visible[index]);
    } else if (e.key === "Backspace" && !query && scope) {
      e.preventDefault();
      setScope(null);
      setSelected(0);
    }
  };

  let lastGroup = "";
  return (
    <dialog
      ref={dialogRef}
      onClose={close}
      onClick={(e) => {
        if (e.target === dialogRef.current) close();
      }}
      aria-label="Command palette"
      // Pinned near the top so the box does not jump as the result list grows and shrinks.
      style={{ marginTop: "12vh" }}
      className="w-[calc(100vw-2rem)] max-w-xl rounded-xl border border-border bg-surface p-0 text-text shadow-2xl"
    >
      {open && (
        <div onKeyDown={onKeyDown}>
          <div className="flex items-center gap-2 border-b border-border px-3">
            {scope ? (
              <button
                type="button"
                onClick={() => {
                  setScope(null);
                  setSelected(0);
                }}
                aria-label="Back to all commands"
                className="rounded p-1 text-muted hover:bg-surface-2"
              >
                <ArrowLeft className="size-4" />
              </button>
            ) : (
              <Search className="size-4 text-muted" aria-hidden />
            )}
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelected(0);
              }}
              placeholder={scope ? `What should happen to ${scope.email}?` : "Type a page, an action, or a user's name or email"}
              aria-label="Search commands and users"
              role="combobox"
              aria-expanded
              aria-controls="palette-list"
              aria-activedescendant={index >= 0 ? `palette-item-${index}` : undefined}
              // The field is always focused while the palette is open, so the global focus ring adds nothing.
              style={{ outline: "none" }}
              className="h-12 w-full bg-transparent text-sm placeholder:text-muted"
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <div ref={listRef} id="palette-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
            {!visible.length && (
              <p className="px-3 py-6 text-center text-sm text-muted">
                {searchUsers && !found ? "Searching users…" : "Nothing matches. Try a user's email, or words like balance, ban, restart."}
              </p>
            )}
            {visible.map((item, i) => {
              const header = item.group !== lastGroup ? item.group : null;
              lastGroup = item.group;
              return (
                <div key={item.id}>
                  {header && <p className="px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">{header}</p>}
                  <button
                    type="button"
                    role="option"
                    id={`palette-item-${i}`}
                    data-index={i}
                    aria-selected={i === index}
                    onMouseMove={() => i !== index && setSelected(i)}
                    onClick={() => runItem(item)}
                    className={`flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-sm ${
                      i === index ? "bg-surface-2" : ""
                    } ${item.danger ? "text-danger" : ""}`}
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted">
                      {item.hint}
                      {i === index && <CornerDownLeft className="size-3.5" aria-hidden />}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex justify-between border-t border-border px-3 py-2 text-[11px] text-muted">
            <span>↑ ↓ to move · Enter to choose · Esc to close</span>
            <span>{scope ? "Backspace to go back" : "Type 2+ letters to find a user"}</span>
          </div>
        </div>
      )}
    </dialog>
  );
}
