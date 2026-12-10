"use client";

import { Play, RotateCw, ScrollText, Server, Square } from "lucide-react";
import { useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import type { ServiceAction, ServiceInfo } from "@/lib/stack-shared";
import { useToast } from "./toast";
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Modal, Notice, Row, Select, Spinner } from "./ui";

const stateTone = (state: string) =>
  state === "running" ? "ok" : state === "restarting" || state === "paused" || state === "created" ? "warn" : "danger";

const DOT: Record<ReturnType<typeof stateTone>, string> = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger" };
const STATE_TEXT: Record<ReturnType<typeof stateTone>, string> = { ok: "", warn: "text-warn", danger: "text-danger" };

const capitalize = (word: string) => (word ? word[0].toUpperCase() + word.slice(1) : word);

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
      footer={<Button variant="primary" onClick={onClose}>Done</Button>}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-xs text-muted">Container output as Docker recorded it, newest last. Timestamps are UTC.</p>
        <div className="flex items-center gap-2">
          <div className="w-36">
            <Select value={tail} onChange={(e) => setTail(Number(e.target.value))} aria-label="Lines to show">
              <option value={100}>Last 100 lines</option>
              <option value={200}>Last 200 lines</option>
              <option value={1000}>Last 1000 lines</option>
              <option value={5000}>Last 5000 lines</option>
            </Select>
          </div>
          <Button onClick={reload} loading={loading}>
            {!loading && <RotateCw aria-hidden />} Refresh
          </Button>
        </div>
      </div>
      {error && <Notice tone="danger" title="Could not read the logs">{error}</Notice>}
      {loading && !data && <Spinner label="Reading logs" />}
      {data && (
        <pre
          tabIndex={0}
          aria-label={`Log output of ${service}`}
          className={`max-h-[56dvh] overflow-auto rounded-lg bg-fill p-3 font-mono text-xs leading-5 whitespace-pre-wrap ${loading ? "opacity-60" : ""}`}
        >
          {data.log.trim() || "No output."}
        </pre>
      )}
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
    <>
      <div className="space-y-6">
        {servicesError && <Notice tone="danger" title="Could not list the containers">{servicesError}</Notice>}

        <div>
          <Card title="Services" description="The containers of the compose stack, as Docker reports them." flush>
            {services.length ? (
              <ul className="inset-rows">
                {services.map((s) => {
                  const tone = stateTone(s.state);
                  const active = s.state === "running" || s.state === "restarting";
                  return (
                    <li
                      key={s.containerId}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 sm:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_auto]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-medium" title={s.name}>{s.service}</span>
                          {s.self && <Badge tone="accent">this panel</Badge>}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-xs text-muted" title={s.image ?? undefined}>
                          {s.image ?? "No image reported"}
                        </div>
                      </div>

                      <div className="col-span-2 row-start-2 min-w-0 sm:col-span-1 sm:row-start-auto">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${STATE_TEXT[tone]}`}>
                            <span aria-hidden className={`size-2 rounded-full ${DOT[tone]}`} />
                            {capitalize(s.state)}
                          </span>
                          {s.restartCount ? (
                            <Badge tone="warn">
                              <RotateCw aria-hidden className="size-3" />
                              {s.restartCount === 1 ? "Restarted once" : `Restarted ${s.restartCount} times`}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-xs text-muted" title={s.startedAt ? `Started ${formatDate(s.startedAt, true)}` : undefined}>
                          {s.status || (s.startedAt ? `Started ${formatDate(s.startedAt, true)}` : "No status reported")}
                        </div>
                      </div>

                      <div className="col-start-2 row-start-1 flex justify-end sm:col-start-3">
                        <IconButton label={`Logs of ${s.service}`} onClick={() => setLogsFor(s.service)}>
                          <ScrollText aria-hidden />
                        </IconButton>
                        <IconButton label={`Restart ${s.service}`} onClick={() => setPending({ target: s, action: "restart" })}>
                          <RotateCw aria-hidden />
                        </IconButton>
                        {active ? (
                          <IconButton
                            label={`Stop ${s.service}`}
                            disabled={s.self}
                            title={s.self ? "The panel cannot stop itself: nothing here could start it again. Use Dokploy." : `Stop ${s.service}`}
                            onClick={() => setPending({ target: s, action: "stop" })}
                          >
                            <Square aria-hidden />
                          </IconButton>
                        ) : (
                          <IconButton label={`Start ${s.service}`} onClick={() => setPending({ target: s, action: "start" })}>
                            <Play aria-hidden />
                          </IconButton>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon={Server} title="No containers found">
                The stack may be stopped or not deployed yet.
              </EmptyState>
            )}
          </Card>
          <p className="mt-2.5 max-w-[78ch] px-1 text-xs text-muted">
            Restart <code>librechat</code> to apply a change to librechat.yaml. Redeploy (Deployments tab) to apply a change to environment
            variables or the compose file: a redeploy leaves a service alone when its definition did not change, so it does not reload
            librechat.yaml.
          </p>
        </div>

        <Card title="Whole stack" flush>
          <div className="inset-rows">
            <Row label="Start every service" hint="Runs docker compose start. Services that are already running are not touched.">
              <Button onClick={() => setStackDialog("start")} disabled={!anyStopped && services.length > 0}>
                <Play aria-hidden /> Start stack
              </Button>
            </Row>
            <Row
              label="Stop every service"
              hint="Runs docker compose stop. This panel stops too, so starting again has to be done from the Dokploy dashboard. Data volumes are kept."
            >
              <Button variant="destructive" onClick={() => { setTyped(""); setStackDialog("stop"); }}>
                <Square aria-hidden /> Stop stack
              </Button>
            </Row>
          </div>
        </Card>
      </div>

      {/* Dialogs stay outside the spaced column: its margins would override the centering of a <dialog>. */}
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
              Dokploy will {pending.action} the <code className="text-[13px] break-all">{pending.target.name}</code> container.
            </p>
            <ul className="list-disc space-y-1 pl-5 text-[13px] text-muted">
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
        <ul className="list-disc space-y-1 pl-5 text-[13px] text-muted">
          <li>LibreChat, MongoDB, search and every other service stop. Users see an error page.</li>
          <li>This panel stops too, so it cannot start the stack again. You will need the Dokploy dashboard: open the compose service there and press Start or Deploy.</li>
          <li>No data is deleted.</li>
        </ul>
        <label className="block space-y-1.5">
          <span className="block text-[13px] font-medium">Type <code>stop</code> to confirm</span>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
      </ConfirmDialog>

      {logsFor && <LogDialog service={logsFor} onClose={() => setLogsFor(null)} />}
    </>
  );
}
