"use client";

import {
  Bot,
  Boxes,
  ChartColumn,
  Database,
  FileCode,
  KeyRound,
  LayoutGrid,
  LogOut,
  Menu,
  MessageCircle,
  Search,
  Server,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, createContext, useContext, useEffect, useRef, useState } from "react";
import { api, useApi } from "@/lib/client";
import { useLocalFlag } from "@/lib/hooks";
import { Assistant } from "./assistant";
import { CommandPalette } from "./command-palette";
import { IconButton, IconTile } from "./ui";
import { UserActionsProvider } from "./user-actions";

export type Me = {
  id: string;
  email: string;
  name: string;
  features: { ai: boolean; aiModel: string; dokploy: boolean };
};

const MeContext = createContext<Me | null>(null);

/** The signed-in admin and which optional integrations are configured; null while loading. */
export function useMe() {
  return useContext(MeContext);
}

type NavItem = { href: string; label: string; icon: LucideIcon; color: string; section: string };

/** Sections follow what the admin is looking after: the people, the product, the machine. */
const NAV: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutGrid, color: "var(--tile-blue)", section: "" },
  { href: "/users", label: "Users", icon: Users, color: "var(--tile-indigo)", section: "People" },
  { href: "/chats", label: "Chats", icon: MessageCircle, color: "var(--tile-green)", section: "People" },
  { href: "/usage", label: "Usage", icon: ChartColumn, color: "var(--tile-orange)", section: "People" },
  { href: "/models", label: "Models", icon: Boxes, color: "var(--tile-purple)", section: "LibreChat" },
  { href: "/settings", label: "Settings", icon: Settings, color: "var(--tile-gray)", section: "LibreChat" },
  { href: "/auth", label: "Sign-in settings", icon: KeyRound, color: "var(--tile-gold)", section: "LibreChat" },
  { href: "/config", label: "Config file", icon: FileCode, color: "var(--tile-graphite)", section: "LibreChat" },
  { href: "/stack", label: "Stack", icon: Server, color: "var(--tile-red)", section: "Server" },
  { href: "/database", label: "Database", icon: Database, color: "var(--tile-teal)", section: "Server" },
];

const SECTIONS = [...new Set(NAV.map((n) => n.section))];

const ASSISTANT_KEY = "librepanel:assistant-open";

const isActive = (pathname: string | null, href: string) =>
  pathname !== null && (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

/**
 * The links of the main navigation. `pathname` is null while the shell of a
 * dynamic route (e.g. /users/[id]) is prerendered, where the URL is not known yet.
 */
function NavLinks({ pathname, onNavigate }: { pathname: string | null; onNavigate?: () => void }) {
  return (
    <>
      {SECTIONS.map((section) => (
        <div key={section} className="mb-3">
          {section && <p className="px-2.5 pt-1 pb-1 text-[11px] font-semibold text-muted">{section}</p>}
          <ul>
            {NAV.filter((n) => n.section === section).map(({ href, label, icon, color }) => {
              const active = isActive(pathname, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`flex h-8 items-center gap-2.5 rounded-lg px-2 text-[13px] transition-colors pointer-coarse:h-10 ${
                      active ? "bg-fill-strong font-medium" : "hover:bg-fill"
                    }`}
                  >
                    <IconTile icon={icon} color={color} />
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}

function CurrentNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return <NavLinks pathname={usePathname()} onNavigate={onNavigate} />;
}

/** usePathname suspends on dynamic routes, so the highlighted link streams in after the shell. */
function Nav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Suspense fallback={<NavLinks pathname={null} onNavigate={onNavigate} />}>
      <CurrentNavLinks onNavigate={onNavigate} />
    </Suspense>
  );
}

/** The page name in the toolbar, shown once the large title has scrolled away. */
function CurrentTitle() {
  const pathname = usePathname();
  return <>{NAV.find((n) => n.href !== "/" && isActive(pathname, n.href))?.label ?? (pathname === "/" ? "Overview" : "")}</>;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

function Sidebar({
  me,
  onSearch,
  onSignOut,
  onNavigate,
}: {
  me: Me | null;
  onSearch: () => void;
  onSignOut: () => void;
  onNavigate?: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="px-3 pt-4 pb-3">
        <p className="px-1.5 text-[15px] font-semibold tracking-[-0.01em]">LibrePanel</p>
        <button
          type="button"
          onClick={onSearch}
          className="mt-3 flex h-8 w-full items-center gap-2 rounded-lg bg-fill px-2 text-[13px] text-muted transition-colors hover:bg-fill-strong pointer-coarse:h-10"
        >
          <Search className="size-3.5" aria-hidden />
          <span className="flex-1 text-left">Search</span>
          <kbd className="font-sans text-[11px] text-muted">⌘K</kbd>
        </button>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-3" aria-label="Main">
        <Nav onNavigate={onNavigate} />
      </nav>
      <div className="flex items-center gap-2.5 border-t border-border px-3 py-3">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-fill-strong text-xs font-semibold">
          {me ? initials(me.name || me.email) : ""}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] leading-tight font-medium">{me?.name ?? " "}</p>
          <p className="truncate text-xs leading-tight text-muted">{me?.email ?? " "}</p>
        </div>
        <IconButton label="Sign out" onClick={onSignOut}>
          <LogOut />
        </IconButton>
      </div>
    </div>
  );
}

/** The navigation as a drawer, for screens too narrow for a fixed sidebar. */
function NavDrawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label="Navigation"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="drawer w-[17rem] max-w-[85vw] bg-sidebar p-0 text-text shadow-pop md:hidden"
    >
      {children}
    </dialog>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { data: me } = useApi<Me>("/api/auth/me");
  const [assistantOpen, setAssistantOpen] = useLocalFlag(ASSISTANT_KEY);
  const toggleAssistant = () => setAssistantOpen(!assistantOpen);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => null);
    // A hard navigation on purpose: it drops every piece of client state from the session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
  };

  const openPalette = () => {
    setDrawerOpen(false);
    setPaletteOpen(true);
  };

  return (
    <MeContext.Provider value={me}>
      <UserActionsProvider>
        <div className="flex h-dvh overflow-hidden">
          <aside className="hidden w-60 shrink-0 border-r border-border bg-sidebar md:block">
            <Sidebar me={me} onSearch={openPalette} onSignOut={logout} />
          </aside>

          <main
            className="relative min-w-0 flex-1 overflow-y-auto"
            onScroll={(e) => {
              const next = e.currentTarget.scrollTop > 36;
              setScrolled((prev) => (prev === next ? prev : next));
            }}
          >
            {/* Content scrolls under the toolbar; its hairline appears only once something is beneath it. */}
            <div
              className={`material-bar sticky top-0 z-30 flex h-12 items-center gap-1 border-b px-2 transition-colors md:px-4 ${
                scrolled ? "border-border" : "border-transparent"
              }`}
            >
              <IconButton label="Open navigation" className="md:hidden" onClick={() => setDrawerOpen(true)}>
                <Menu />
              </IconButton>
              <p
                aria-hidden
                className={`min-w-0 flex-1 truncate px-1 text-[15px] font-semibold transition-opacity duration-200 ${
                  scrolled ? "opacity-100" : "opacity-0"
                }`}
              >
                <Suspense fallback={null}>
                  <CurrentTitle />
                </Suspense>
              </p>
              <IconButton label="Search or run a command" className="md:hidden" onClick={openPalette}>
                <Search />
              </IconButton>
              <button
                type="button"
                onClick={toggleAssistant}
                aria-pressed={assistantOpen}
                className={`pressable flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium pointer-coarse:h-10 ${
                  assistantOpen ? "bg-accent/12 text-accent" : "bg-fill hover:bg-fill-strong"
                }`}
              >
                <Bot className="size-4" aria-hidden />
                Assistant
              </button>
            </div>
            <div className="mx-auto max-w-[1120px] px-4 pt-2 pb-16 md:px-8">{children}</div>
          </main>

          {assistantOpen && (
            <aside
              className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-border bg-surface shadow-pop xl:static xl:z-auto xl:w-[26rem] xl:shadow-none"
              aria-label="AI assistant"
            >
              <Assistant onClose={toggleAssistant} />
            </aside>
          )}
        </div>
        <NavDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)}>
          <Sidebar me={me} onSearch={openPalette} onSignOut={logout} onNavigate={() => setDrawerOpen(false)} />
        </NavDrawer>
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          nav={NAV}
          onToggleAssistant={toggleAssistant}
          onSignOut={logout}
        />
      </UserActionsProvider>
    </MeContext.Provider>
  );
}
