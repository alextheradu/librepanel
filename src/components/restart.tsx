"use client";

import { RotateCw } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/client";
import { PANEL_SERVICE } from "@/lib/stack-shared";
import { useMe } from "./shell";
import { useToast } from "./toast";
import { Button, ConfirmDialog } from "./ui";

/**
 * Restarts one service's container through Dokploy, always after a confirmation.
 * Restarting `librechat` is how a librechat.yaml change takes effect: a redeploy
 * leaves a service alone when its compose definition did not change.
 */
export function RestartServiceButton({
  service,
  label,
  variant = "secondary",
  size = "md",
  onDone,
}: {
  service: string;
  label?: string;
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
  onDone?: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const configured = me?.features.dokploy ?? false;
  const isPanel = service === PANEL_SERVICE;
  const isLibreChat = service === "librechat";

  return (
    <>
      <Button
        variant={variant}
        size={size}
        onClick={() => setOpen(true)}
        disabled={!configured}
        title={configured ? undefined : "Set DOKPLOY_URL, DOKPLOY_API_KEY and DOKPLOY_COMPOSE_ID on the panel to enable this"}
      >
        <RotateCw className={size === "sm" ? "size-3.5" : "size-4"} aria-hidden />
        {label ?? `Restart ${service}`}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Restart ${service}?`}
        confirmLabel="Restart now"
        onConfirm={async () => {
          const result = await api<{ deferred: boolean }>("/api/stack/services", {
            method: "POST",
            body: { service, action: "restart" },
          });
          toast(result.deferred ? "The panel is restarting. Reload this page in a few seconds." : `${service} restarted`);
          onDone?.();
        }}
      >
        <p>
          Dokploy restarts the <span className="font-mono">{service}</span> container. Nothing is rebuilt and no other service is touched.
        </p>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          {isLibreChat && (
            <>
              <li>LibreChat is unavailable for roughly 10 to 30 seconds and chats in progress are interrupted.</li>
              <li>It reads librechat.yaml again when it starts. A broken file will stop it from starting.</li>
            </>
          )}
          {isPanel && <li>This panel goes offline while it restarts. Reload the page after a few seconds.</li>}
          {!isLibreChat && !isPanel && <li>Anything that depends on this service fails until it is back.</li>}
          <li>Changes to environment variables or the compose file are not applied by a restart. Those need a redeploy.</li>
        </ul>
      </ConfirmDialog>
    </>
  );
}
