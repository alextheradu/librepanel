"use client";

import { Bot, ChartColumn, FileCode, KeyRound, LayoutDashboard, LogOut, Rocket, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext } from "react";
import { api, useApi } from "@/lib/client";
import { useLocalFlag } from "@/lib/hooks";
import { Assistant } from "./assistant";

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

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/users", label: "Users", icon: Users },
  { href: "/usage", label: "Usage", icon: ChartColumn },
  { href: "/config", label: "Config", icon: FileCode },
  { href: "/auth", label: "Sign-in settings", icon: KeyRound },
  { href: "/deploy", label: "Deploy", icon: Rocket },
];

const ASSISTANT_KEY = "librepanel:assistant-open";

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data: me } = useApi<Me>("/api/auth/me");
  const [assistantOpen, setAssistantOpen] = useLocalFlag(ASSISTANT_KEY);
  const toggleAssistant = () => setAssistantOpen(!assistantOpen);

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => null);
    // A hard navigation on purpose: it drops every piece of client state from the session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
  };

  return (
    <MeContext.Provider value={me}>
      <div className="flex h-dvh overflow-hidden">
        <aside className="hidden w-56 shrink-0 flex-col border-r border-border bg-surface md:flex">
          <div className="px-4 py-4">
            <p className="text-base font-semibold tracking-tight">LibrePanel</p>
            <p className="text-xs text-muted">LibreChat admin</p>
          </div>
          <nav className="flex-1 space-y-0.5 px-2" aria-label="Main">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm ${
                    active ? "bg-surface-2 font-medium" : "text-muted hover:bg-surface-2 hover:text-text"
                  }`}
                >
                  <Icon className="size-4" aria-hidden />
                  {label}
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-border p-3">
            <p className="truncate text-sm font-medium">{me?.name ?? " "}</p>
            <p className="truncate text-xs text-muted">{me?.email ?? " "}</p>
            <button
              type="button"
              onClick={logout}
              className="mt-2 flex items-center gap-1.5 text-xs text-muted hover:text-text"
            >
              <LogOut className="size-3.5" aria-hidden />
              Sign out
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2">
            <nav className="flex gap-1 overflow-x-auto md:hidden" aria-label="Main">
              {NAV.map(({ href, label }) => {
                const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`rounded-md px-2 py-1.5 text-sm whitespace-nowrap ${active ? "bg-surface-2 font-medium" : "text-muted"}`}
                  >
                    {label}
                  </Link>
                );
              })}
            </nav>
            <div className="hidden md:block" />
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" onClick={logout} className="p-1.5 text-muted md:hidden" aria-label="Sign out">
                <LogOut className="size-4" />
              </button>
              <button
                type="button"
                onClick={toggleAssistant}
                aria-pressed={assistantOpen}
                className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm ${
                  assistantOpen ? "border-accent text-accent" : "border-border hover:bg-surface-2"
                }`}
              >
                <Bot className="size-4" aria-hidden />
                Assistant
              </button>
            </div>
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-6xl px-4 py-6 md:px-6">{children}</div>
          </main>
        </div>

        {assistantOpen && (
          <aside
            className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-border bg-surface shadow-2xl xl:static xl:z-auto xl:w-[26rem] xl:shadow-none"
            aria-label="AI assistant"
          >
            <Assistant onClose={toggleAssistant} />
          </aside>
        )}
      </div>
    </MeContext.Provider>
  );
}
