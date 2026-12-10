"use client";

import { Rocket, RotateCw, ScrollText } from "lucide-react";
import { useState } from "react";
import { formatDate, useApi } from "@/lib/client";
import { RedeployButton } from "./redeploy";
import { Badge, Button, Card, EmptyState, IconButton, Modal, Notice, Select, Spinner } from "./ui";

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

/** How long a deployment took, from the two timestamps Dokploy records. */
function duration(d: Deployment): string {
  if (d.status === "running") return "In progress";
  if (!d.createdAt || !d.finishedAt) return "";
  const seconds = Math.round((new Date(d.finishedAt).getTime() - new Date(d.createdAt).getTime()) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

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
      footer={<Button variant="primary" onClick={onClose}>Done</Button>}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <Badge tone={statusTone(deployment.status)}>{deployment.status}</Badge>
          <span>
            Started {formatDate(deployment.createdAt, true)}
            {deployment.status === "running" ? ". Still running, use Refresh to follow it." : ""}
          </span>
        </p>
        <div className="flex items-center gap-2">
          <div className="w-36">
            <Select value={tail} onChange={(e) => setTail(Number(e.target.value))} aria-label="Lines to show">
              <option value={100}>Last 100 lines</option>
              <option value={300}>Last 300 lines</option>
              <option value={1000}>Last 1000 lines</option>
              <option value={5000}>Last 5000 lines</option>
            </Select>
          </div>
          <Button onClick={reload} loading={loading}>
            {!loading && <RotateCw aria-hidden />} Refresh
          </Button>
        </div>
      </div>
      {error && <Notice tone="danger" title="Could not read the log">{error}</Notice>}
      {loading && !data && <Spinner label="Reading log" />}
      {data && (
        <pre
          tabIndex={0}
          aria-label="Deploy log output"
          className={`max-h-[56dvh] overflow-auto rounded-lg bg-fill p-3 font-mono text-xs leading-5 whitespace-pre-wrap ${loading ? "opacity-60" : ""}`}
        >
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
    <>
      <div className="space-y-6">
        <Card
          title="Compose stack"
          description={
            <>
              A redeploy rebuilds the panel image and recreates the services whose environment or compose definition changed. Services that
              did not change keep running, so to apply a librechat.yaml edit restart <code>librechat</code> on the Services tab instead.
            </>
          }
          actions={<RedeployButton reason="manual redeploy" variant="primary" onQueued={() => setTimeout(onChanged, 1500)} />}
        >
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            <div className="min-w-0">
              <dt className="text-xs text-muted">Name</dt>
              <dd className="mt-0.5 font-medium break-words">{compose.name || "Not set"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted">App name</dt>
              <dd className="mt-0.5 font-mono text-[13px] break-all">{compose.appName || "Not set"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted">Source</dt>
              <dd className="mt-0.5">{compose.sourceType || "Not set"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted">Status</dt>
              <dd className="mt-0.5"><Badge tone={statusTone(compose.status)}>{compose.status}</Badge></dd>
            </div>
          </dl>
        </Card>

        <Card
          title="Recent deployments"
          description={inProgress ? "Refreshing every 5 seconds while a deployment runs." : undefined}
          flush
        >
          {deployments.length ? (
            <ul className="inset-rows">
              {deployments.map((d) => {
                const took = duration(d);
                return (
                  <li
                    key={d.deploymentId}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-2.5 pr-2.5 pl-4 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-sm font-medium break-words">{d.title || d.deploymentId}</span>
                        <Badge tone={statusTone(d.status)}>{d.status}</Badge>
                      </div>
                      {d.description && <p className="mt-0.5 text-xs break-words text-muted">{d.description}</p>}
                      {d.errorMessage && <p className="mt-0.5 text-xs break-words text-danger">{d.errorMessage}</p>}
                    </div>
                    <div className="tabular col-start-1 row-start-2 flex items-center gap-x-3 text-xs whitespace-nowrap text-muted sm:col-start-2 sm:row-start-1 sm:text-[13px]">
                      <span title={d.finishedAt ? `Finished ${formatDate(d.finishedAt, true)}` : undefined}>{formatDate(d.createdAt, true)}</span>
                      <span className="sm:w-24 sm:text-right">{took}</span>
                    </div>
                    <div className="col-start-2 row-span-2 row-start-1 sm:col-start-3 sm:row-span-1">
                      <IconButton label={`View the log of ${d.title || d.deploymentId}`} onClick={() => setLogFor(d)}>
                        <ScrollText aria-hidden />
                      </IconButton>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState icon={Rocket} title="No deployments recorded">
              Each redeploy is listed here with its status and log.
            </EmptyState>
          )}
        </Card>
      </div>

      {/* Dialogs stay outside the spaced column: its margins would override the centering of a <dialog>. */}
      {logFor && <DeploymentLogDialog deployment={logFor} onClose={() => setLogFor(null)} />}
    </>
  );
}
