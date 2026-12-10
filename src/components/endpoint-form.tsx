"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { envVarName, type EndpointForm, type TokenRates } from "@/lib/config-schema";
import { Toggle } from "./settings-shared";
import { Button, Field, IconButton, Input, Modal, Textarea } from "./ui";

type RateRow = { model: string; prompt: string; completion: string; context: string };

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Model, three numbers and a remove button on one line; on narrow screens the model takes its own line. */
const RATE_GRID = "grid grid-cols-[repeat(3,minmax(0,1fr))_auto] gap-2 sm:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]";

/**
 * Form for one `endpoints.custom` entry. The API key is entered as the NAME of
 * an environment variable and written as `${NAME}`, so the secret itself never
 * lands in librechat.yaml.
 */
export function EndpointDialog({
  initial,
  existingNames,
  onClose,
  onSubmit,
  submitLabel = "Apply to editor",
}: {
  /** null creates a new endpoint. */
  initial: EndpointForm | null;
  existingNames: string[];
  onClose: () => void;
  onSubmit: (endpoint: EndpointForm) => void;
  submitLabel?: string;
}) {
  const initialEnv = initial ? envVarName(initial.apiKey) : null;
  const literalKey = Boolean(initial && initial.apiKey && !initialEnv && initial.apiKey !== "user_provided");

  const [name, setName] = useState(initial?.name ?? "");
  const [baseURL, setBaseURL] = useState(initial?.baseURL ?? "");
  const [userProvided, setUserProvided] = useState(initial?.apiKey === "user_provided");
  const [keyEnv, setKeyEnv] = useState(initialEnv ?? "");
  const [models, setModels] = useState((initial?.models ?? []).join("\n"));
  const [fetchModels, setFetchModels] = useState(initial?.fetch ?? true);
  const [rates, setRates] = useState<RateRow[]>(
    Object.entries(initial?.tokenConfig ?? {}).map(([model, r]) => ({
      model,
      prompt: String(r.prompt),
      completion: String(r.completion),
      context: String(r.context),
    })),
  );

  const modelList = models.split(/[\n,]/).map((m) => m.trim()).filter(Boolean);
  const errors: string[] = [];
  if (!name.trim()) errors.push("Name is required.");
  else if (existingNames.some((n) => n.toLowerCase() === name.trim().toLowerCase())) errors.push("Another endpoint already uses this name.");
  if (!/^https?:\/\/\S+$/i.test(baseURL.trim()) && !envVarName(baseURL.trim())) errors.push("Base URL must start with http:// or https://.");
  if (!userProvided && !literalKey && !ENV_NAME.test(keyEnv.trim())) errors.push("Enter the name of the env var holding the API key, like OPENROUTER_KEY.");
  if (!userProvided && literalKey && keyEnv.trim() && !ENV_NAME.test(keyEnv.trim())) errors.push("The env var name may only contain letters, digits and underscores.");
  if (!modelList.length) errors.push("List at least one model (LibreChat requires a default list even when fetching).");
  const badRate = rates.find(
    (r) => !r.model.trim() || [r.prompt, r.completion, r.context].some((v) => v.trim() === "" || !Number.isFinite(Number(v)) || Number(v) < 0),
  );
  if (badRate) errors.push("Every token config row needs a model and three non-negative numbers.");

  const submit = () => {
    const tokenConfig: Record<string, TokenRates> = {};
    for (const r of rates) {
      tokenConfig[r.model.trim()] = { prompt: Number(r.prompt), completion: Number(r.completion), context: Number(r.context) };
    }
    onSubmit({
      name: name.trim(),
      baseURL: baseURL.trim(),
      apiKey: userProvided ? "user_provided" : keyEnv.trim() ? `\${${keyEnv.trim()}}` : (initial?.apiKey ?? ""),
      models: modelList,
      fetch: fetchModels,
      tokenConfig,
    });
  };

  const setRate = (i: number, patch: Partial<RateRow>) => setRates((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? `Edit endpoint: ${initial.name}` : "New custom endpoint"}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={errors.length > 0} onClick={submit}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
          <Field label="Name" hint="Shown in LibreChat's endpoint menu.">
            {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="OpenRouter" />}
          </Field>
          <Field label="Base URL">
            {(id) => <Input id={id} value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder="https://openrouter.ai/api/v1" spellCheck={false} className="font-mono" />}
          </Field>
        </div>

        <div>
          <Field
            label="API key environment variable"
            hint={
              userProvided
                ? "Each user enters their own key in LibreChat."
                : keyEnv.trim()
                  ? <>Written as <code>{`\${${keyEnv.trim()}}`}</code>. The variable must exist on the librechat service.</>
                  : literalKey
                    ? "The file currently holds a literal key. It is kept unless you enter a variable name here."
                    : "The variable must be set on the librechat service in Dokploy."
            }
          >
            {(id) => (
              <Input id={id} value={keyEnv} onChange={(e) => setKeyEnv(e.target.value)} placeholder="OPENROUTER_KEY" disabled={userProvided} spellCheck={false} className="font-mono" />
            )}
          </Field>
          <div className="mt-1">
            <Toggle checked={userProvided} onChange={setUserProvided} label="Users provide their own key" />
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <Field label="Models" hint="One per line. These are the defaults shown when fetching is off or fails.">
            {(id) => (
              <Textarea
                id={id}
                value={models}
                onChange={(e) => setModels(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder={"moonshotai/kimi-k3\nzai/glm-5.3"}
                className="font-mono"
              />
            )}
          </Field>
          <div className="mt-1">
            <Toggle
              checked={fetchModels}
              onChange={setFetchModels}
              label={
                <>
                  Fetch the model list from the provider (<code className="text-[13px]">models.fetch</code>)
                </>
              }
            />
          </div>
        </div>

        <fieldset className="space-y-2 border-t border-border pt-4">
          <legend className="contents text-[13px] font-medium">Token config (optional)</legend>
          <p className="text-xs text-muted">
            Per-model pricing in USD per 1M tokens and the context window in tokens. Needed for balances to charge correctly on models LibreChat does not know.
          </p>
          {rates.length > 0 && (
            <div aria-hidden className={`${RATE_GRID} pt-1 text-xs text-muted max-sm:hidden`}>
              <span>Model</span><span>Prompt $/1M</span><span>Completion $/1M</span><span>Context</span><span className="w-8 pointer-coarse:w-10" />
            </div>
          )}
          {rates.map((r, i) => (
            <div key={i} className={`${RATE_GRID} items-center max-sm:pt-1`}>
              <Input aria-label="Model" placeholder="Model id" value={r.model} onChange={(e) => setRate(i, { model: e.target.value })} className="font-mono max-sm:col-span-full" spellCheck={false} />
              <Input aria-label="Prompt rate" placeholder="Prompt" inputMode="decimal" value={r.prompt} onChange={(e) => setRate(i, { prompt: e.target.value })} className="tabular" />
              <Input aria-label="Completion rate" placeholder="Completion" inputMode="decimal" value={r.completion} onChange={(e) => setRate(i, { completion: e.target.value })} className="tabular" />
              <Input aria-label="Context window" placeholder="Context" inputMode="numeric" value={r.context} onChange={(e) => setRate(i, { context: e.target.value })} className="tabular" />
              <IconButton label="Remove row" onClick={() => setRates((rows) => rows.filter((_, j) => j !== i))}>
                <Trash2 />
              </IconButton>
            </div>
          ))}
          <Button size="sm" onClick={() => setRates((rows) => [...rows, { model: modelList[rows.length] ?? "", prompt: "", completion: "", context: "" }])}>
            <Plus aria-hidden /> Add model pricing
          </Button>
        </fieldset>

        {errors.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-danger">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
