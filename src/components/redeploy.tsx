"use client";

import { Rocket } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/client";
import { useMe } from "./shell";
import { useToast } from "./toast";
import { Button, ConfirmDialog } from "./ui";

/** The one place a redeploy is triggered from the UI; it always asks first. */
export function RedeployButton({
  reason,
  label = "Redeploy",
  variant = "secondary",
  onQueued,
}: {
  reason: string;
  label?: string;
  variant?: "primary" | "secondary";
  onQueued?: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const configured = me?.features.dokploy ?? false;

  return (
    <>
      <Button
        variant={variant}
        onClick={() => setOpen(true)}
        disabled={!configured}
        title={configured ? undefined : "Set DOKPLOY_URL, DOKPLOY_API_KEY and DOKPLOY_COMPOSE_ID on the panel to enable this"}
      >
        <Rocket aria-hidden />
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Redeploy the LibreChat stack?"
        confirmLabel="Redeploy now"
        onConfirm={async () => {
          await api("/api/deploy", { method: "POST", body: { confirm: true, reason } });
          toast("Deployment queued in Dokploy");
          onQueued?.();
        }}
      >
        <p>
          Dokploy runs the compose stack again with the saved compose file and environment (<span className="font-mono">docker compose up</span>).
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] text-muted">
          <li>Services whose environment or compose definition changed are recreated. LibreChat is briefly unavailable if it is one of them.</li>
          <li>This panel is rebuilt from its repository and restarts. Reload the page after a minute or two.</li>
          <li>Services that did not change keep running. A librechat.yaml edit is not picked up this way: restart the librechat service instead (Stack, Services).</li>
          <li>A broken compose file or env value can stop a service from starting.</li>
        </ul>
        <p className="text-[13px] text-muted">
          Reason: <span className="text-text">{reason}</span>
        </p>
      </ConfirmDialog>
    </>
  );
}
