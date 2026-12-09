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
        <Rocket className="size-4" aria-hidden />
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
        <p>Dokploy will redeploy the whole compose stack so that config and environment changes take effect.</p>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>LibreChat is briefly unavailable and active chats are interrupted.</li>
          <li>This panel is part of the stack, so it restarts too. Reload the page after a minute.</li>
          <li>A broken librechat.yaml or env value will stop LibreChat from starting.</li>
        </ul>
        <p className="text-muted">
          Reason: <span className="text-text">{reason}</span>
        </p>
      </ConfirmDialog>
    </>
  );
}
