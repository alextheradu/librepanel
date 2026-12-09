"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { StackCompose } from "@/components/stack-compose";
import { StackDeployments, type ComposeSummary, type Deployment } from "@/components/stack-deployments";
import { StackEnv } from "@/components/stack-env";
import { StackServices } from "@/components/stack-services";
import { Badge, Button, Notice, PageHeader, Spinner } from "@/components/ui";
import { useApi } from "@/lib/client";
import type { ServiceInfo } from "@/lib/stack-shared";

type StackState =
  | { configured: false }
  | {
      configured: true;
      compose: ComposeSummary;
      services: ServiceInfo[];
      servicesError: string | null;
      deployments: Deployment[];
    };

const TABS = [
  { id: "services", label: "Services" },
  { id: "deployments", label: "Deployments" },
  { id: "env", label: "Environment" },
  { id: "compose", label: "Compose file" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/**
 * The open tab lives in the URL hash (/stack#env), so other pages and the
 * command palette can link straight to one.
 */
function useHashTab(): [TabId, (tab: TabId) => void] {
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => "",
  );
  const tab = TABS.find((t) => t.id === hash)?.id ?? "services";
  const setTab = useCallback((next: TabId) => {
    window.history.replaceState(null, "", `#${next}`);
    window.dispatchEvent(new Event("hashchange"));
  }, []);
  return [tab, setTab];
}

export default function StackPage() {
  const [tab, setTab] = useHashTab();
  const { data, error, loading, reload } = useApi<StackState>("/api/stack");

  const configured = data?.configured === true;
  const inProgress = configured && (data.compose.status === "running" || data.deployments.some((d) => d.status === "running"));

  // Poll only while a deployment runs. Containers are not polled: a crash-looping
  // service would otherwise keep this page querying Docker for as long as it is open.
  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [inProgress, reload]);

  const down = configured ? data.services.filter((s) => s.state !== "running").length : 0;

  return (
    <>
      <PageHeader
        title="Stack"
        description="The Docker Compose stack LibreChat runs in, controlled through Dokploy: containers, deployments, environment variables and the compose file."
        actions={<Button onClick={reload}>Refresh</Button>}
      />

      <div className="space-y-4">
        {error && <Notice tone="danger" title="Could not reach Dokploy">{error}</Notice>}
        {loading && !data && <Spinner />}
        {data && !data.configured && (
          <Notice tone="warn" title="Dokploy is not connected">
            Set <code className="font-mono">DOKPLOY_URL</code>, <code className="font-mono">DOKPLOY_API_KEY</code> and{" "}
            <code className="font-mono">DOKPLOY_COMPOSE_ID</code> on the panel service. Until then, manage the stack from the Dokploy dashboard.
          </Notice>
        )}

        {configured && (
          <>
            <div role="tablist" aria-label="Stack views" className="flex gap-1 overflow-x-auto border-b border-border">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  id={`stack-tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls="stack-tabpanel"
                  onClick={() => setTab(t.id)}
                  className={`-mb-px flex items-center gap-2 rounded-t-md border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
                    tab === t.id ? "border-accent font-medium" : "border-transparent text-muted hover:text-text"
                  }`}
                >
                  {t.label}
                  {t.id === "services" && down > 0 && <Badge tone="danger">{down} not running</Badge>}
                  {t.id === "deployments" && inProgress && <Badge tone="accent">running</Badge>}
                </button>
              ))}
            </div>

            <div role="tabpanel" id="stack-tabpanel" aria-labelledby={`stack-tab-${tab}`}>
              {tab === "services" && (
                <StackServices services={data.services} servicesError={data.servicesError} onChanged={reload} />
              )}
              {tab === "deployments" && (
                <StackDeployments compose={data.compose} deployments={data.deployments} inProgress={inProgress} onChanged={reload} />
              )}
              {tab === "env" && <StackEnv />}
              {tab === "compose" && <StackCompose />}
            </div>
          </>
        )}
      </div>
    </>
  );
}
