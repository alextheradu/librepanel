"use client";

import { useEffect } from "react";
import { RedeployButton } from "@/components/redeploy";
import { Badge, Button, Card, Notice, PageHeader, Spinner, Table, Td, Th } from "@/components/ui";
import { formatDate, useApi } from "@/lib/client";

type Deployment = {
  deploymentId: string;
  title: string;
  description: string | null;
  status: string;
  createdAt: string | null;
  finishedAt: string | null;
  errorMessage: string | null;
};

type DeployState =
  | { configured: false }
  | {
      configured: true;
      compose: { name: string; appName: string; status: string; sourceType: string };
      deployments: Deployment[];
    };

const tone = (status: string) =>
  status === "done" ? "ok" : status === "error" ? "danger" : status === "running" ? "accent" : "neutral";

export default function DeployPage() {
  const { data, error, loading, reload } = useApi<DeployState>("/api/deploy");

  const inProgress =
    data?.configured === true &&
    (data.compose.status === "running" || data.deployments.some((d) => d.status === "running"));

  // Poll only while something is actually deploying.
  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [inProgress, reload]);

  return (
    <>
      <PageHeader
        title="Deploy"
        description="Changes to librechat.yaml and to environment variables take effect when the compose stack is redeployed through Dokploy."
        actions={
          <>
            <Button onClick={reload}>Refresh</Button>
            <RedeployButton reason="manual redeploy" variant="primary" onQueued={() => setTimeout(reload, 1500)} />
          </>
        }
      />

      <div className="space-y-4">
        {error && (
          <Notice tone="danger" title="Could not reach Dokploy">
            {error}
          </Notice>
        )}
        {loading && !data && <Spinner />}
        {data && !data.configured && (
          <Notice tone="warn" title="Dokploy is not connected">
            Set <code className="font-mono">DOKPLOY_URL</code>, <code className="font-mono">DOKPLOY_API_KEY</code> and{" "}
            <code className="font-mono">DOKPLOY_COMPOSE_ID</code> on the panel service. Until then, redeploy from the Dokploy dashboard.
          </Notice>
        )}

        {data?.configured && (
          <>
            <Card title="Compose stack">
              <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted">Name</dt>
                  <dd className="font-medium">{data.compose.name || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">App name</dt>
                  <dd className="font-mono text-xs">{data.compose.appName || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Source</dt>
                  <dd>{data.compose.sourceType || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Status</dt>
                  <dd><Badge tone={tone(data.compose.status)}>{data.compose.status}</Badge></dd>
                </div>
              </dl>
            </Card>

            <Card title="Recent deployments" description={inProgress ? "Refreshing every 5 seconds while a deployment runs." : undefined} flush>
              <Table head={<><Th>Started</Th><Th>Title</Th><Th>Status</Th><Th>Finished</Th></>}>
                {data.deployments.map((d) => (
                  <tr key={d.deploymentId}>
                    <Td className="whitespace-nowrap">{formatDate(d.createdAt, true)}</Td>
                    <Td>
                      <div>{d.title}</div>
                      {d.description && <div className="text-xs text-muted">{d.description}</div>}
                      {d.errorMessage && <div className="text-xs text-danger">{d.errorMessage}</div>}
                    </Td>
                    <Td><Badge tone={tone(d.status)}>{d.status}</Badge></Td>
                    <Td className="whitespace-nowrap text-muted">{formatDate(d.finishedAt, true)}</Td>
                  </tr>
                ))}
                {!data.deployments.length && (
                  <tr><Td className="text-muted">No deployments recorded.</Td><Td /><Td /><Td /></tr>
                )}
              </Table>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
