"use client";

import { Play, Power, RotateCw, ScrollText, Square } from "lucide-react";
import { useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import type { ServiceAction, ServiceInfo } from "@/lib/stack-shared";
import { useToast } from "./toast";
import { Badge, Button, Card, ConfirmDialog, Input, Modal, Notice, Select, Spinner, Table, Td, Th } from "./ui";

const stateTone = (state: string) =>
  state === "running" ? "ok" : state === "restarting" || state === "paused" || state === "created" ? "warn" : "danger";

const ACTION_VERB: Record<ServiceAction, string> = { restart: "Restart", stop: "Stop", start: "Start" };
const ACTION_DONE: Record<ServiceAction, string> = { restart: "restarted", stop: "stopped", start: "started" };

function consequences(target: ServiceInfo, action: ServiceAction): string[] {
  const list: string[] = [];
  if (target.self) {
    list.push("This panel runs in that container. It goes offline for a few seconds; reload the page afterwards.");
  } else if (target.service === "librechat") {
    if (action === "stop") list.push("LibreChat goes offline for everyone until you start it again.");
    else list.push("LibreChat is unavailable for roughly 10 to 30 seconds and chats in progress are interrupted.");
    if (action !== "stop") list.push("It reads librechat.yaml again when it starts. A broken file will stop it from starting.");
  } else if (target.service === "mongodb") {
    if (action !== "start") list.push("LibreChat and this panel lose their database while it is down. Sign-in and every page that reads data will fail.");
  } else if (action !== "start") {
    list.push("Features of LibreChat that depend on this service fail while it is down.");
  }
  if (action === "restart") list.push("A restart does not apply environment or compose file changes. Those need a redeploy.");
  if (action === "stop") list.push("It stays stopped until you start it here or redeploy.");
  return list;
}

function LogDialog({ service, onClose }: { service: string; onClose: () => void }) {
  const [tail, setTail] = useState(200);
  const { data, error, loading, reload } = useApi<{ log: string }>(
    `/api/stack/logs?service=${encodeURIComponent(service)}&tail=${tail}`,
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`Logs: ${service}`}
      size="xl"
      footer={
        <>
          <Select value={tail} onChange={(e) => setTail(Number(e.target.value))} aria-label="Lines to show" className="!w-36">
            <option value={100}>Last 100 lines</option>
            <option value={200}>Last 200 lines</option>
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
      {error && <Notice tone="danger" title="Could not read the logs">{error}</Notice>}
      {loading && !data && <Spinner label="Reading logs" />}
      {data && (
        <pre className={`max-h-[60vh] overflow-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-xs leading-5 whitespace-pre-wrap ${loading ? "opacity-60" : ""}`}>
          {data.log.trim() || "No output."}
        </pre>
      )}
      <p className="mt-2 text-xs text-muted">Container output as Docker recorded it, newest last. Timestamps are UTC.</p>
    </Modal>
  );
}

export function StackServices({
  services,
  servicesError,
  onChanged,
}: {
  services: ServiceInfo[];
  servicesError: string | null;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [pending, setPending] = useState<{ target: ServiceInfo; action: ServiceAction } | null>(null);
  const [logsFor, setLogsFor] = useState<string | null>(null);
  const [stackDialog, setStackDialog] = useState<"start" | "stop" | null>(null);
  const [typed, setTyped] = useState("");

  // Docker reports "restarting" or a stale status for a moment after an action; look again shortly.
  const refreshSoon = () => {
    onChanged();
    setTimeout(onChanged, 2500);
    setTimeout(onChanged, 8000);
  };

  const anyStopped = services.some((s) => s.state !== "running");

  return (
    <div className="space-y-4">
      <Notice tone="neutral" title="Restart or redeploy?">
        Restart <span className="font-mono">librechat</span> to apply a change to librechat.yaml. Redeploy (Deployments tab) to apply a change to
        environment variables or the compose file: a redeploy leaves a service alone when its definition did not change, so it does not
        reload librechat.yaml.
      </Notice>

      {servicesError && <Notice tone="danger" title="Could not list the containers">{servicesError}</Notice>}

      <Card title="Services" description="One row per container of the compose stack, as Docker reports it." flush>
        <Table head={<><Th>Service</Th><Th>State</Th><Th>Image</Th><Th>Started</Th><Th align="right">Actions</Th></>}>
          {services.map((s) => (
            <tr key={s.containerId}>
              <Td>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{s.service}</span>
                  {s.self && <Badge tone="accent">this panel</Badge>}
                </div>
                <div className="max-w-64 truncate font-mono text-xs text-muted" title={s.name}>{s.name}</div>
              </Td>
              <Td className="min-w-40">
                <Badge tone={stateTone(s.state)}>{s.state}</Badge>
                <div className="mt-1 text-xs text-muted">
                  {s.status}
                  {s.restartCount ? ` · ${s.restartCount} restarts` : ""}
                </div>
              </Td>
              <Td className="max-w-56">
                <span className="block truncate font-mono text-xs" title={s.image ?? undefined}>{s.image ?? "—"}</span>
              </Td>
              <Td className="whitespace-nowrap text-muted">{formatDate(s.startedAt, true)}</Td>
              <Td align="right">
                <div className="flex justify-end gap-1.5">
                  <Button size="sm" onClick={() => setLogsFor(s.service)}>
                    <ScrollText className="size-3.5" aria-hidden /> Logs
                  </Button>
                  <Button size="sm" onClick={() => setPending({ target: s, action: "restart" })}>
                    <RotateCw className="size-3.5" aria-hidden /> Restart
                  </Button>
                  {s.state === "running" || s.state === "restarting" ? (
                    <Button
                      size="sm"
                      disabled={s.self}
                      title={s.self ? "The panel cannot stop itself: nothing here could start it again. Use Dokploy." : undefined}
                      onClick={() => setPending({ target: s, action: "stop" })}
                    >
                      <Square className="size-3.5" aria-hidden /> Stop
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setPending({ target: s, action: "start" })}>
                      <Play className="size-3.5" aria-hidden /> Start
                    </Button>
                  )}
                </div>
              </Td>
            </tr>
          ))}
          {!services.length && (
            <tr><Td className="text-muted">No containers found. The stack may be stopped or not deployed yet.</Td><Td /><Td /><Td /><Td /></tr>
          )}
        </Table>
      </Card>

      <Card
        title="Whole stack"
        description="Starts or stops every service at once (docker compose start / stop). Data volumes are kept."
        actions={
          <>
            <Button onClick={() => setStackDialog("start")} disabled={!anyStopped && services.length > 0}>
              <Play className="size-4" aria-hidden /> Start stack
            </Button>
            <Button variant="danger" onClick={() => { setTyped(""); setStackDialog("stop"); }}>
              <Power className="size-4" aria-hidden /> Stop stack
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Stopping the stack also stops this panel. Starting it again has to be done from the Dokploy dashboard.
        </p>
      </Card>

      <ConfirmDialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title={pending ? `${ACTION_VERB[pending.action]} ${pending.target.service}?` : ""}
        confirmLabel={pending ? `${ACTION_VERB[pending.action]} now` : ""}
        danger={pending?.action === "stop"}
        onConfirm={async () => {
          if (!pending) return;
          const result = await api<{ deferred: boolean }>("/api/stack/services", {
            method: "POST",
            body: { service: pending.target.service, action: pending.action },
          });
          toast(
            result.deferred
              ? "The panel is restarting. Reload this page in a few seconds."
              : `${pending.target.service} ${ACTION_DONE[pending.action]}`,
          );
          refreshSoon();
        }}
      >
        {pending && (
          <>
            <p>
              Dokploy will {pending.action} the <span className="font-mono">{pending.target.name}</span> container.
            </p>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              {consequences(pending.target, pending.action).map((line) => <li key={line}>{line}</li>)}
            </ul>
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={stackDialog === "start"}
        onClose={() => setStackDialog(null)}
        title="Start the whole stack?"
        confirmLabel="Start stack"
        onConfirm={async () => {
          await api("/api/stack/control", { method: "POST", body: { action: "start" } });
          toast("Stack started");
          refreshSoon();
        }}
      >
        <p>Dokploy starts every stopped service of the stack with its existing containers. Running services are not touched.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={stackDialog === "stop"}
        onClose={() => setStackDialog(null)}
        title="Stop the whole stack?"
        confirmLabel="Stop everything"
        danger
        disabled={typed.trim().toLowerCase() !== "stop"}
        onConfirm={async () => {
          await api("/api/stack/control", { method: "POST", body: { action: "stop", confirmText: "stop" } });
          toast("Stopping the stack. This panel goes offline with it.", "info");
        }}
      >
        <p className="font-medium text-danger">This takes LibreChat and this panel offline.</p>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>LibreChat, MongoDB, search and every other service stop. Users see an error page.</li>
          <li>This panel stops too, so it cannot start the stack again. You will need the Dokploy dashboard: open the compose service there and press Start or Deploy.</li>
          <li>No data is deleted.</li>
        </ul>
        <label className="block space-y-1">
          <span className="block text-xs font-medium text-muted">Type <span className="font-mono">stop</span> to confirm</span>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
      </ConfirmDialog>

      {logsFor && <LogDialog service={logsFor} onClose={() => setLogsFor(null)} />}
    </div>
  );
}
