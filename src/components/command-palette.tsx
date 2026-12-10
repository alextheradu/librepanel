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

/** A key cap in the hint bar. */
function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="grid h-[18px] min-w-[18px] place-items-center rounded bg-fill px-1 font-sans text-[11px] leading-none">{children}</kbd>;
}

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
      // Pinned near the top so the box does not jump as the result list grows and shrinks. No transitions anywhere in here.
      className="instant mt-[12vh] w-[calc(100vw-1.5rem)] max-w-xl overflow-hidden rounded-2xl bg-elevated p-0 text-text shadow-pop outline-none max-sm:mt-[6vh]"
    >
      {open && (
        <div onKeyDown={onKeyDown}>
          <div className="flex items-center gap-2.5 border-b border-border pr-4 pl-4">
            {scope ? (
              <button
                type="button"
                onClick={() => {
                  setScope(null);
                  setSelected(0);
                }}
                aria-label="Back to all commands"
                title="Back to all commands"
                className="-ml-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-fill hover:text-text"
              >
                <ArrowLeft className="size-[18px]" aria-hidden />
              </button>
            ) : (
              <Search className="size-[18px] shrink-0 text-muted" aria-hidden />
            )}
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelected(0);
              }}
              placeholder={scope ? `What should happen to ${scope.email}?` : "Search pages, actions and users"}
              aria-label="Search commands and users"
              role="combobox"
              aria-expanded
              aria-controls="palette-list"
              aria-activedescendant={index >= 0 ? `palette-item-${index}` : undefined}
              // The field is always focused while the palette is open, so a focus ring would add nothing.
              className="h-14 min-w-0 flex-1 bg-transparent text-[17px] tracking-[-0.01em] text-ellipsis outline-none placeholder:text-muted"
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <div ref={listRef} id="palette-list" role="listbox" className="max-h-[min(52dvh,26rem)] scroll-py-1.5 overflow-y-auto p-1.5">
            {!visible.length && (
              <p className="px-3 py-8 text-center text-sm text-muted">
                {searchUsers && !found ? "Searching users…" : "Nothing matches. Try a user's email, or words like balance, ban, restart."}
              </p>
            )}
            {visible.map((item, i) => {
              const header = item.group !== lastGroup ? item.group : null;
              lastGroup = item.group;
              const active = i === index;
              return (
                <div key={item.id}>
                  {header && <p className="truncate px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted">{header}</p>}
                  <button
                    type="button"
                    role="option"
                    id={`palette-item-${i}`}
                    data-index={i}
                    aria-selected={active}
                    onMouseMove={() => !active && setSelected(i)}
                    onClick={() => runItem(item)}
                    className={`flex min-h-9 w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm pointer-coarse:min-h-11 ${
                      active ? "bg-accent-fill text-accent-fg" : item.danger ? "text-danger" : ""
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    <span className={`flex min-w-0 shrink items-center gap-2 text-[13px] ${active ? "text-accent-fg" : "text-muted"}`}>
                      {item.hint && <span className="truncate">{item.hint}</span>}
                      {active && <CornerDownLeft className="size-3.5 shrink-0" aria-hidden />}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-border px-4 py-2.5 text-xs text-muted">
            <span className="flex items-center gap-3 max-sm:hidden pointer-coarse:hidden">
              <span className="flex items-center gap-1"><Key>↑</Key><Key>↓</Key> Move</span>
              <span className="flex items-center gap-1"><Key>↵</Key> Choose</span>
              <span className="flex items-center gap-1"><Key>esc</Key> Close</span>
            </span>
            <span className="truncate">{scope ? "Backspace to go back" : "Type 2+ letters to find a user"}</span>
          </div>
        </div>
      )}
    </dialog>
  );
}
