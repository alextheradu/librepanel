"use client";

import { Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { RestartNotice, useConfigEditor } from "@/components/config-save";
import { EndpointDialog } from "@/components/endpoint-form";
import { ModelPicker } from "@/components/model-picker";
import { Toggle } from "@/components/settings-shared";
import { Badge, Button, Card, ConfirmDialog, Notice, PageHeader, Spinner } from "@/components/ui";
import {
  addEndpointModels,
  envVarName,
  readEndpoints,
  removeEndpointByName,
  removeEndpointModel,
  setEndpointFetch,
  upsertEndpoint,
  type EndpointForm,
} from "@/lib/config-schema";
import { formatUsd } from "@/lib/money";

const hostOf = (baseURL: string) => {
  try {
    return new URL(baseURL).host;
  } catch {
    return baseURL;
  }
};

export default function ModelsPage() {
  const { file, error, loading, propose, dialog } = useConfigEditor();
  const [picker, setPicker] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ index: number | null } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const endpoints = useMemo<{ list: EndpointForm[]; error: string | null }>(() => {
    if (!file) return { list: [], error: null };
    try {
      return { list: readEndpoints(file.text), error: null };
    } catch (e) {
      return { list: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [file]);
  const text = file?.text ?? "";
  const pickerEndpoint = picker === null ? null : endpoints.list.find((e) => e.name === picker) ?? null;

  return (
    <>
      <PageHeader
        title="Models"
        description="The custom endpoints in librechat.yaml and the models each one offers in LibreChat. Pick models from the provider's own list; every change is shown as a diff before it is saved."
        actions={
          <Button variant="primary" disabled={!file || Boolean(endpoints.error)} onClick={() => setEditing({ index: null })}>
            <Plus className="size-4" aria-hidden /> Add endpoint
          </Button>
        }
      />
      <div className="space-y-4">
        <RestartNotice />
        {error && <Notice tone="danger" title="Could not read the config">{error}</Notice>}
        {loading && !file && <Spinner />}
        {endpoints.error && (
          <Notice tone="danger" title="librechat.yaml has a syntax error" action={<Link href="/config" className="text-sm underline">Fix it in the config file</Link>}>
            {endpoints.error}
          </Notice>
        )}
        {file && !endpoints.error && !endpoints.list.length && (
          <Notice title="No custom endpoints yet">
            Add one for each OpenAI-compatible provider you use, for example Vercel AI Gateway or OpenRouter. Built-in endpoints (OpenAI, Anthropic, Google) are configured through environment variables instead.
          </Notice>
        )}

        {endpoints.list.map((e, index) => {
          const keyVar = envVarName(e.apiKey);
          const pricedCount = Object.keys(e.tokenConfig).length;
          return (
            <Card
              key={`${e.name}-${index}`}
              title={e.name || "(unnamed endpoint)"}
              description={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-mono">{hostOf(e.baseURL)}</span>
                  {keyVar ? (
                    <span>
                      key from <code className="font-mono">{keyVar}</code>
                    </span>
                  ) : e.apiKey === "user_provided" ? (
                    <Badge>users bring their own key</Badge>
                  ) : (
                    <Badge tone="warn">literal key in file</Badge>
                  )}
                </span>
              }
              actions={
                <>
                  <Button size="sm" variant="primary" onClick={() => setPicker(e.name)}>
                    <Plus className="size-3.5" aria-hidden /> Add models
                  </Button>
                  <Button size="sm" onClick={() => setEditing({ index })}>
                    <Pencil className="size-3.5" aria-hidden /> Edit
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`Remove endpoint ${e.name}`} onClick={() => setRemoving(e.name)}>
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </>
              }
            >
              <div className="space-y-3">
                <ul className="flex flex-wrap gap-1.5" aria-label={`Models on ${e.name}`}>
                  {e.models.map((model) => {
                    const rates = e.tokenConfig[model];
                    return (
                      <li key={model} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 py-1 pr-1 pl-2 text-xs">
                        <span className="font-mono">{model}</span>
                        {rates && (
                          <span className="text-muted" title="Price per 1M tokens from tokenConfig">
                            {formatUsd(rates.prompt)} / {formatUsd(rates.completion)}
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${model}`}
                          title={e.models.length === 1 ? "An endpoint needs at least one model" : "Remove"}
                          disabled={e.models.length === 1}
                          onClick={() => propose(() => removeEndpointModel(text, e.name, model), `remove ${model} from ${e.name}`)}
                          className="rounded p-0.5 text-muted hover:text-danger disabled:opacity-30 disabled:hover:text-muted"
                        >
                          <X className="size-3.5" />
                        </button>
                      </li>
                    );
                  })}
                  {!e.models.length && <li className="text-sm text-danger">No models listed. LibreChat requires at least one.</li>}
                </ul>
                <p className="text-xs text-muted">
                  {e.models.length} model{e.models.length === 1 ? "" : "s"}
                  {pricedCount ? ` · ${pricedCount} with pricing (prompt / completion per 1M tokens)` : " · no pricing set, so LibreChat charges its default rate for unknown models"}
                </p>
                <Toggle
                  checked={e.fetch}
                  onChange={(fetch) => propose(() => setEndpointFetch(text, e.name, fetch), `${fetch ? "enable" : "disable"} model fetching on ${e.name}`)}
                  label="Let LibreChat fetch the provider's full model list"
                  hint="On: users see every model the provider offers and the list above is only the fallback. Off: users see exactly the models listed above."
                />
              </div>
            </Card>
          );
        })}
      </div>

      {pickerEndpoint && (
        <ModelPicker
          key={pickerEndpoint.name}
          endpoint={pickerEndpoint}
          onClose={() => setPicker(null)}
          onSubmit={(models, rates) => {
            const name = pickerEndpoint.name;
            setPicker(null);
            propose(() => addEndpointModels(text, name, models, rates), `add ${models.length} model${models.length === 1 ? "" : "s"} to ${name}`);
          }}
        />
      )}
      {editing && (
        <EndpointDialog
          key={editing.index ?? "new"}
          initial={editing.index === null ? null : endpoints.list[editing.index]}
          existingNames={endpoints.list.filter((_, i) => i !== editing.index).map((e) => e.name)}
          submitLabel="Review change"
          onClose={() => setEditing(null)}
          onSubmit={(endpoint) => {
            const index = editing.index;
            setEditing(null);
            propose(() => upsertEndpoint(text, index, endpoint), index === null ? `new endpoint ${endpoint.name}` : `endpoint ${endpoint.name}`);
          }}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove endpoint ${removing ?? ""}?`}
        confirmLabel="Review removal"
        danger
        onConfirm={() => {
          const name = removing;
          if (name) propose(() => removeEndpointByName(text, name), `remove endpoint ${name}`);
        }}
      >
        <p>
          The endpoint and all its models disappear from LibreChat after the next restart. Chats that used it keep their history but cannot continue on it. You review the exact lines before anything is saved.
        </p>
      </ConfirmDialog>
      {dialog}
    </>
  );
}
