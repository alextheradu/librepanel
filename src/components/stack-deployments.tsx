"use client";

import { RotateCw, ScrollText } from "lucide-react";
import { useState } from "react";
import { formatDate, useApi } from "@/lib/client";
import { RedeployButton } from "./redeploy";
import { Badge, Button, Card, Modal, Notice, Select, Spinner, Table, Td, Th } from "./ui";

export type Deployment = {
  deploymentId: string;
  title: string;
  description: string | null;
  status: string;
  createdAt: string | null;
  finishedAt: string | null;
  errorMessage: string | null;
};

export type ComposeSummary = { name: string; appName: string; status: string; sourceType: string };

export const statusTone = (status: string) =>
  status === "done" ? "ok" : status === "error" ? "danger" : status === "running" ? "accent" : "neutral";

function DeploymentLogDialog({ deployment, onClose }: { deployment: Deployment; onClose: () => void }) {
  const [tail, setTail] = useState(300);
  const { data, error, loading, reload } = useApi<{ log: string }>(
    `/api/stack/deployments/${encodeURIComponent(deployment.deploymentId)}/log?tail=${tail}`,
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`Deploy log: ${deployment.title || deployment.deploymentId}`}
      size="xl"
      footer={
        <>
          <Select value={tail} onChange={(e) => setTail(Number(e.target.value))} aria-label="Lines to show" className="!w-36">
            <option value={100}>Last 100 lines</option>
            <option value={300}>Last 300 lines</option>
            <option value={1000}>Last 1000 lines</option>
            <option value={5000}>Last 5000 lines</option>
          </Select>
          <Button onClick={reload} loading={loading}>
            <RotateCw className="size-4" aria-hidden /> Refresh
          </Button>
          <Button variant="primary" onClick={onClose}>Close</Button>
        </>
      }
    >
      <p className="mb-2 text-xs text-muted">
        Started {formatDate(deployment.createdAt, true)} · status {deployment.status}
        {deployment.status === "running" ? " · still running, use Refresh to follow it" : ""}
      </p>
      {error && <Notice tone="danger" title="Could not read the log">{error}</Notice>}
      {loading && !data && <Spinner label="Reading log" />}
      {data && (
        <pre className={`max-h-[60vh] overflow-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-xs leading-5 whitespace-pre-wrap ${loading ? "opacity-60" : ""}`}>
          {data.log.trim() || "The log is empty or no longer on the server."}
        </pre>
      )}
    </Modal>
  );
}

export function StackDeployments({
  compose,
  deployments,
  inProgress,
  onChanged,
}: {
  compose: ComposeSummary;
  deployments: Deployment[];
  inProgress: boolean;
  onChanged: () => void;
}) {
  const [logFor, setLogFor] = useState<Deployment | null>(null);

  return (
    <div className="space-y-4">
      <Card
        title="Compose stack"
        actions={<RedeployButton reason="manual redeploy" variant="primary" onQueued={() => setTimeout(onChanged, 1500)} />}
      >
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted">Name</dt>
            <dd className="font-medium">{compose.name || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">App name</dt>
            <dd className="font-mono text-xs break-all">{compose.appName || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Source</dt>
            <dd>{compose.sourceType || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Status</dt>
            <dd><Badge tone={statusTone(compose.status)}>{compose.status}</Badge></dd>
          </div>
        </dl>
        <p className="mt-4 text-sm text-muted">
          A redeploy rebuilds the panel image and recreates the services whose environment or compose definition changed. Services that did
          not change keep running, so to apply a librechat.yaml edit restart <span className="font-mono">librechat</span> on the Services tab instead.
        </p>
      </Card>

      <Card
        title="Recent deployments"
        description={inProgress ? "Refreshing every 5 seconds while a deployment runs." : undefined}
        flush
      >
        <Table head={<><Th>Started</Th><Th>Title</Th><Th>Status</Th><Th>Finished</Th><Th align="right">Log</Th></>}>
          {deployments.map((d) => (
            <tr key={d.deploymentId}>
              <Td className="whitespace-nowrap">{formatDate(d.createdAt, true)}</Td>
              <Td>
                <div>{d.title}</div>
                {d.description && <div className="text-xs text-muted">{d.description}</div>}
                {d.errorMessage && <div className="text-xs text-danger">{d.errorMessage}</div>}
              </Td>
              <Td><Badge tone={statusTone(d.status)}>{d.status}</Badge></Td>
              <Td className="whitespace-nowrap text-muted">{formatDate(d.finishedAt, true)}</Td>
              <Td align="right">
                <Button size="sm" onClick={() => setLogFor(d)}>
                  <ScrollText className="size-3.5" aria-hidden /> View log
                </Button>
              </Td>
            </tr>
          ))}
          {!deployments.length && (
            <tr><Td className="text-muted">No deployments recorded.</Td><Td /><Td /><Td /><Td /></tr>
          )}
        </Table>
      </Card>

      {logFor && <DeploymentLogDialog deployment={logFor} onClose={() => setLogFor(null)} />}
    </div>
  );
}
