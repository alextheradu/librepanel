"use client";

import { ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import {
  BUILTIN_ENDPOINTS,
  moveModelSpec,
  readEndpoints,
  readModelSpecs,
  removeModelSpec,
  setModelSpecFlags,
  upsertModelSpec,
  type EndpointForm,
  type ModelSpecForm,
} from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { MoveButtons, Toggle } from "./settings-shared";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, IconButton, Input, Modal } from "./ui";

/** A `Toggle` padded to line up with the rows around it. */
const TOGGLE_ROW = "flex min-h-11 flex-col justify-center px-4 py-0.5";

const EMPTY: ModelSpecForm = { name: "", label: "", description: "", default: false, group: "", endpoint: "", model: "" };

function SpecDialog({
  initial,
  existingNames,
  endpoints,
  onClose,
  onSubmit,
}: {
  initial: ModelSpecForm | null;
  existingNames: string[];
  endpoints: EndpointForm[];
  onClose: () => void;
  onSubmit: (spec: ModelSpecForm) => void;
}) {
  const [spec, setSpec] = useState<ModelSpecForm>(initial ?? EMPTY);
  const set = (patch: Partial<ModelSpecForm>) => setSpec((s) => ({ ...s, ...patch }));
  const endpointList = useId();
  const modelList = useId();

  const custom = endpoints.find((e) => e.name.toLowerCase() === spec.endpoint.trim().toLowerCase());
  const errors: string[] = [];
  if (!spec.name.trim()) errors.push("Name is required.");
  else if (existingNames.includes(spec.name.trim())) errors.push("Another spec already uses this name.");
  if (!spec.label.trim()) errors.push("Label is required.");
  if (!spec.endpoint.trim()) errors.push("Pick the endpoint this spec uses.");
  const unknownEndpoint = spec.endpoint.trim() !== "" && !custom && !BUILTIN_ENDPOINTS.includes(spec.endpoint.trim());

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? `Edit model spec: ${initial.label || initial.name}` : "New model spec"}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={errors.length > 0} onClick={() => onSubmit(spec)}>
            Review change
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Label" hint="What users see in the model menu.">
            {(id) => <Input id={id} value={spec.label} onChange={(e) => set({ label: e.target.value })} placeholder="Kimi K3" />}
          </Field>
          <Field label="Name" hint="Unique id. Chats remember it, so avoid renaming later.">
            {(id) => <Input id={id} value={spec.name} onChange={(e) => set({ name: e.target.value })} placeholder="kimi-k3" spellCheck={false} className="font-mono" />}
          </Field>
        </div>
        <Field label="Description (optional)" hint="Shown under the label in the menu.">
          {(id) => <Input id={id} value={spec.description} onChange={(e) => set({ description: e.target.value })} />}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Endpoint"
            hint="A custom endpoint's name, or a built-in one such as openAI or anthropic."
            error={unknownEndpoint ? "No custom endpoint has this name, and it is not a built-in endpoint. Check the spelling." : null}
          >
            {(id) => <Input id={id} list={endpointList} value={spec.endpoint} onChange={(e) => set({ endpoint: e.target.value })} spellCheck={false} />}
          </Field>
          <Field label="Model" hint={custom ? "One of this endpoint's models, or any id it accepts." : "The model id sent to the endpoint."}>
            {(id) => <Input id={id} list={modelList} value={spec.model} onChange={(e) => set({ model: e.target.value })} spellCheck={false} className="font-mono" />}
          </Field>
        </div>
        <datalist id={endpointList}>
          {[...endpoints.map((e) => e.name), ...BUILTIN_ENDPOINTS].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <datalist id={modelList}>
          {(custom?.models ?? []).map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <Field label="Group (optional)" hint="Specs with the same group are shown together in the menu.">
          {(id) => <Input id={id} value={spec.group} onChange={(e) => set({ group: e.target.value })} className="max-w-xs" />}
        </Field>
        <div className="border-t border-border pt-2">
          <Toggle checked={spec.default} onChange={(v) => set({ default: v })} label="Default for new chats" hint="Only one spec can be the default; marking this one clears the flag on the others." />
        </div>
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

export function ModelSpecSettings({ text, propose }: { text: string; propose: Propose }) {
  const specs = useMemo(() => readModelSpecs(text), [text]);
  const endpoints = useMemo(() => {
    try {
      return readEndpoints(text);
    } catch {
      return [];
    }
  }, [text]);
  const [dialog, setDialog] = useState<{ index: number | null } | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const removingSpec = removing === null ? null : specs.list[removing];

  return (
    <>
      <div className="space-y-6">
        <Card
          flush
          title="Model specs"
          description="Named presets that appear in LibreChat's model menu, in this order. Each one pins an endpoint and a model; other preset options already in the file are kept."
          actions={
            <Button size="sm" onClick={() => setDialog({ index: null })}>
              <Plus aria-hidden /> Add spec
            </Button>
          }
        >
          {specs.list.length > 0 ? (
            <ol className="inset-rows">
              {specs.list.map((s, i) => (
                <li key={`${s.name}-${i}`} className="flex min-h-11 items-center gap-3 py-2.5 pr-2.5 pl-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="font-medium">{s.label || "(no label)"}</span>
                      <code className="font-mono text-xs text-muted">{s.name}</code>
                      {s.default && <Badge tone="accent">Default</Badge>}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                      {s.endpoint ? <span>{s.endpoint}</span> : <Badge tone="danger">No endpoint</Badge>}
                      <span aria-hidden>·</span>
                      {s.model ? <code className="font-mono break-all">{s.model}</code> : <span>no model set</span>}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center">
                    <MoveButtons index={i} count={specs.list.length} label={s.label || s.name} onMove={(from, to) => propose(() => moveModelSpec(text, from, to), "reorder model specs")} />
                    <IconButton label={`Edit ${s.name}`} onClick={() => setDialog({ index: i })}>
                      <Pencil />
                    </IconButton>
                    <IconButton label={`Remove ${s.name}`} onClick={() => setRemoving(i)}>
                      <Trash2 />
                    </IconButton>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState icon={ListChecks} title="No model specs yet">
              Users pick from the endpoints and their models directly.
            </EmptyState>
          )}
        </Card>

        <Card flush title="How specs apply" description="Each switch opens the review step straight away.">
          <div className="inset-rows">
            <div className={TOGGLE_ROW}>
              <Toggle
                checked={specs.enforce}
                onChange={(enforce) => propose(() => setModelSpecFlags(text, { enforce }), enforce ? "enforce model specs" : "stop enforcing model specs")}
                label="Enforce"
                hint="Users can only chat through the specs above; the plain endpoint and model pickers are hidden."
              />
            </div>
            <div className={TOGGLE_ROW}>
              <Toggle
                checked={specs.prioritize}
                onChange={(prioritize) => propose(() => setModelSpecFlags(text, { prioritize }), prioritize ? "prioritize model specs" : "stop prioritizing model specs")}
                label="Prioritize"
                hint="Model specs take priority over the default endpoint settings when both apply. On by default."
              />
            </div>
          </div>
        </Card>
      </div>

      {dialog && (
        <SpecDialog
          key={dialog.index ?? "new"}
          initial={dialog.index === null ? null : specs.list[dialog.index]}
          existingNames={specs.list.filter((_, i) => i !== dialog.index).map((s) => s.name)}
          endpoints={endpoints}
          onClose={() => setDialog(null)}
          onSubmit={(spec) => {
            const index = dialog.index;
            setDialog(null);
            propose(() => upsertModelSpec(text, index, spec), index === null ? `new model spec ${spec.label}` : `model spec ${spec.label}`);
          }}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove model spec ${removingSpec?.label || removingSpec?.name || ""}?`}
        confirmLabel="Review removal"
        danger
        onConfirm={() => {
          const index = removing;
          if (index !== null) propose(() => removeModelSpec(text, index), `remove model spec ${removingSpec?.label ?? ""}`);
        }}
      >
        <p>The spec disappears from the model menu after the next restart. Chats that used it keep their history. You review the exact lines before anything is saved.</p>
      </ConfirmDialog>
    </>
  );
}
