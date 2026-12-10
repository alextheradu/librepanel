"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { StackCompose } from "@/components/stack-compose";
import { StackDeployments, type ComposeSummary, type Deployment } from "@/components/stack-deployments";
import { StackEnv } from "@/components/stack-env";
import { StackServices } from "@/components/stack-services";
import { Button, Notice, PageHeader, Segmented, Spinner } from "@/components/ui";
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

  // The status rides along in the tab as a dot plus words, in the tab's own text color so it
  // stays readable on the selected segment. Memoized so the control only re-measures on change.
  const tabItems = useMemo(
    () =>
      TABS.map((t) => {
        const note =
          t.id === "services" && down > 0
            ? { dot: "bg-danger", text: `${down} not running` }
            : t.id === "deployments" && inProgress
              ? { dot: "bg-accent", text: "running" }
              : null;
        return {
          id: t.id,
          label: note ? (
            <span className="inline-flex items-center gap-2">
              {t.label}
              <span className="inline-flex items-center gap-1 text-xs font-normal">
                <span aria-hidden className={`size-1.5 rounded-full ${note.dot}`} />
                {note.text}
              </span>
            </span>
          ) : (
            t.label
          ),
        };
      }),
    [down, inProgress],
  );

  return (
    <>
      <PageHeader
        title="Stack"
        description="The Docker Compose stack LibreChat runs in, managed through Dokploy."
        actions={<Button onClick={reload}>Refresh</Button>}
      />

      <div className="space-y-5">
        {error && <Notice tone="danger" title="Could not reach Dokploy">{error}</Notice>}
        {loading && !data && <Spinner />}
        {data && !data.configured && (
          <Notice tone="warn" title="Dokploy is not connected">
            Set <code>DOKPLOY_URL</code>, <code>DOKPLOY_API_KEY</code> and <code>DOKPLOY_COMPOSE_ID</code> on the panel service. Until then,
            manage the stack from the Dokploy dashboard.
          </Notice>
        )}

        {configured && (
          <>
            <Segmented items={tabItems} value={tab} onChange={setTab} label="Stack views" idPrefix="stack-tab" controls="stack-tabpanel" />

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
