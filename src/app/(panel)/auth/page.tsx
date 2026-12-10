"use client";

import { Copy } from "lucide-react";
import { useId, useState } from "react";
import { RedeployButton } from "@/components/redeploy";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, ConfirmDialog, IconButton, Input, Notice, PageHeader, Row, Select, Spinner } from "@/components/ui";
import { api, useApi } from "@/lib/client";

type Setting = {
  key: string;
  label: string;
  kind: "boolean" | "text" | "secret";
  suggested?: string;
  help?: string;
  isSet: boolean;
  value: string;
  passedThrough: boolean | null;
};

type Group = { id: string; title: string; description: string; callbackPath?: string; settings: Setting[] };

type AuthSettings =
  | { configured: false }
  | {
      configured: true;
      librechatUrl: string;
      compose: { name: string; status: string; sourceType: string };
      groups: Group[];
    };

/** `null` means "remove the variable"; a missing key means "leave it alone". */
type Edits = Record<string, string | null>;

function SettingInput({ setting, edits, onEdit, id }: { setting: Setting; edits: Edits; onEdit: (value: string | null | undefined) => void; id: string }) {
  const edited = setting.key in edits;
  if (setting.kind === "boolean") {
    const current = edited ? (edits[setting.key] ?? "") : setting.value;
    return (
      <Select
        id={id}
        value={current}
        onChange={(e) => {
          const next = e.target.value;
          if (next === setting.value) onEdit(undefined);
          else onEdit(next === "" ? null : next);
        }}
      >
        <option value="">Not set (LibreChat default)</option>
        <option value="true">On</option>
        <option value="false">Off</option>
      </Select>
    );
  }
  if (setting.kind === "secret") {
    return (
      <Input
        id={id}
        type="password"
        autoComplete="new-password"
        value={edited ? (edits[setting.key] ?? "") : ""}
        placeholder={setting.isSet ? "Set. Leave blank to keep the current value" : "Not set"}
        onChange={(e) => onEdit(e.target.value === "" ? undefined : e.target.value)}
        className="font-mono placeholder:font-sans"
      />
    );
  }
  return (
    <Input
      id={id}
      value={edited ? (edits[setting.key] ?? "") : setting.value}
      placeholder={setting.suggested ? `Not set. Usually ${setting.suggested}` : "Not set"}
      spellCheck={false}
      onChange={(e) => {
        const next = e.target.value;
        if (next === setting.value) onEdit(undefined);
        else onEdit(next === "" ? null : next);
      }}
      className="font-mono placeholder:font-sans"
    />
  );
}

/** One variable as a settings row: what it is and its env name on the left, the control on the right. */
function SettingRow({ setting, edits, onEdit }: { setting: Setting; edits: Edits; onEdit: (value: string | null | undefined) => void }) {
  const id = useId();
  const edited = setting.key in edits;
  return (
    <Row
      htmlFor={id}
      label={setting.label}
      className="max-sm:[&>div:last-child]:w-full"
      hint={
        <>
          <code className="break-all">{setting.key}</code>
          {setting.help && <span className="mt-0.5 block">{setting.help}</span>}
          {edited && <span className="mt-0.5 block font-medium text-warn">Unsaved{edits[setting.key] === null ? ": will be removed" : ""}</span>}
        </>
      }
    >
      <div className="w-full sm:w-80">
        <SettingInput id={id} setting={setting} edits={edits} onEdit={onEdit} />
      </div>
    </Row>
  );
}

export default function AuthSettingsPage() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<AuthSettings>("/api/auth-settings");
  const [edits, setEdits] = useState<Edits>({});
  const [confirming, setConfirming] = useState(false);
  const [needsDeploy, setNeedsDeploy] = useState(false);

  const editKeys = Object.keys(edits);
  const setEdit = (key: string, value: string | null | undefined) =>
    setEdits((current) => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => null);
    toast("Copied", "info");
  };

  const allSettings = data?.configured ? data.groups.flatMap((g) => g.settings) : [];
  const missingPassThrough = allSettings.filter(
    (s) => s.passedThrough === false && (s.isSet || (s.key in edits && edits[s.key] !== null)),
  );

  return (
    <>
      <PageHeader
        title="Sign-in settings"
        description="Login and OAuth options are environment variables on the librechat service. They are stored in Dokploy and applied on the next deploy."
        actions={
          <>
            {editKeys.length > 0 && <Button onClick={() => setEdits({})}>Discard</Button>}
            <Button variant="primary" disabled={!editKeys.length} onClick={() => setConfirming(true)}>
              Save {editKeys.length || ""} change{editKeys.length === 1 ? "" : "s"}
            </Button>
            <RedeployButton reason="apply sign-in settings" onQueued={() => setNeedsDeploy(false)} />
          </>
        }
      />

      <div className="space-y-6">
        {error && <Notice tone="danger" title="Could not load settings from Dokploy">{error}</Notice>}
        {loading && !data && <Spinner />}
        {data && !data.configured && (
          <Notice tone="warn" title="Dokploy is not connected">
            Set <code>DOKPLOY_URL</code>, <code>DOKPLOY_API_KEY</code> and <code>DOKPLOY_COMPOSE_ID</code> on the panel service to manage these settings here.
          </Notice>
        )}

        {needsDeploy && (
          <Notice tone="accent" title="Saved to Dokploy, not yet live">
            The new values reach LibreChat only after the stack is redeployed.
          </Notice>
        )}

        {missingPassThrough.length > 0 && (
          <Notice tone="warn" title="The compose file does not pass these variables to LibreChat">
            <p>Add these lines under the librechat service&apos;s <code>environment:</code> in the compose file, or the values will never reach the container:</p>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-fill px-3 py-2 text-xs text-text">
              {missingPassThrough.map((s) => `- ${s.key}=\${${s.key}}`).join("\n")}
            </pre>
          </Notice>
        )}

        {data?.configured &&
          data.groups.map((group) => {
            const redirect = group.callbackPath
              ? `${data.librechatUrl || "https://<your LibreChat domain>"}${group.callbackPath}`
              : null;
            const idSet = group.settings.find((s) => s.key.endsWith("_CLIENT_ID"))?.isSet;
            const secretSet = group.settings.find((s) => s.key.endsWith("_CLIENT_SECRET"))?.isSet;
            return (
              <Card
                key={group.id}
                flush
                title={group.title}
                description={group.description}
                actions={group.callbackPath ? <Badge tone={idSet && secretSet ? "ok" : "neutral"}>{idSet && secretSet ? "Credentials set" : "Not configured"}</Badge> : undefined}
              >
                <div className="inset-rows">
                  {group.settings.map((setting) => (
                    <SettingRow key={setting.key} setting={setting} edits={edits} onEdit={(value) => setEdit(setting.key, value)} />
                  ))}
                  {redirect && (
                    <div className="px-4 py-2.5">
                      <p className="text-sm">Redirect URI</p>
                      <p className="mt-0.5 text-xs text-muted">Register this with {group.title}.</p>
                      <div className="mt-1.5 flex items-center gap-1 rounded-lg bg-fill py-0.5 pr-0.5 pl-2.5">
                        <code className="min-w-0 flex-1 text-xs break-all">{redirect}</code>
                        <IconButton label="Copy redirect URI" onClick={() => copy(redirect)}>
                          <Copy />
                        </IconButton>
                      </div>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Save to Dokploy?"
        confirmLabel="Save environment"
        onConfirm={async () => {
          await api("/api/auth-settings", { method: "PUT", body: { updates: edits } });
          setEdits({});
          setNeedsDeploy(true);
          toast("Environment saved in Dokploy");
          reload();
        }}
      >
        <p>These variables are written to the compose service&apos;s environment in Dokploy. Other variables are left untouched.</p>
        <ul className="space-y-1 rounded-lg bg-fill px-3 py-2.5 font-mono text-xs break-all">
          {editKeys.map((key) => {
            const setting = allSettings.find((s) => s.key === key);
            const value = edits[key];
            return (
              <li key={key}>
                {key} → {value === null ? <span className="text-danger">removed</span> : setting?.kind === "secret" ? "(new secret)" : value}
              </li>
            );
          })}
        </ul>
        <p className="text-muted">Nothing changes in LibreChat until you redeploy, which is a separate, confirmed step.</p>
      </ConfirmDialog>
    </>
  );
}
