"use client";

import { useMemo, useState } from "react";
import { INTERFACE_FIELDS, interfaceValue, readInterface, setInterfaceValues, type InterfaceField } from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { FormActions, Toggle } from "./settings-shared";
import { Card, Field, Input, Select } from "./ui";

const GROUPS = [...new Set(INTERFACE_FIELDS.map((f) => f.group))];
const UNSET = "__unset__";

/** Text shown in an input for a value from the file. */
const asText = (value: unknown): string =>
  Array.isArray(value) ? value.join("\n") : value === undefined || value === null ? "" : String(value);

export function InterfaceSettings({ text, propose }: { text: string; propose: Propose }) {
  const section = useMemo(() => readInterface(text), [text]);
  /** Only what the admin touched, by dotted path; `undefined` means "remove the key". */
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  const [filter, setFilter] = useState("");

  const edit = (field: InterfaceField, value: unknown) =>
    setEdits((prev) => {
      const next = { ...prev };
      const same = JSON.stringify(value ?? null) === JSON.stringify(interfaceValue(section, field) ?? null);
      if (same) delete next[field.path];
      else next[field.path] = value;
      return next;
    });

  const invalid = useMemo(() => {
    for (const field of INTERFACE_FIELDS) {
      if (!(field.path in edits) || field.kind !== "number") continue;
      const value = edits[field.path];
      if (value === undefined) continue;
      if (typeof value !== "number" || !Number.isFinite(value)) return `${field.label}: enter a number.`;
      if ((field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max)) {
        return `${field.label}: must be between ${field.min} and ${field.max}.`;
      }
    }
    return null;
  }, [edits]);

  const next = useMemo(() => {
    try {
      return setInterfaceValues(text, edits);
    } catch {
      return null;
    }
  }, [text, edits]);
  const dirty = next !== null && next !== text;

  const needle = filter.trim().toLowerCase();
  const visible = (f: InterfaceField) => !needle || `${f.label} ${f.path} ${f.group}`.toLowerCase().includes(needle);

  const control = (field: InterfaceField) => {
    const touched = field.path in edits;
    const value = touched ? edits[field.path] : interfaceValue(section, field);

    if (field.kind === "boolean") {
      return (
        <Toggle
          key={field.path}
          checked={value === true}
          onChange={(v) => edit(field, v)}
          label={field.label}
          hint={
            <>
              <code className="font-mono">{field.path}</code>
              {field.hint ? ` · ${field.hint}` : ""}
            </>
          }
          changed={touched}
        />
      );
    }

    const label = touched ? `${field.label} (changed)` : field.label;
    const hint = (
      <>
        <code className="font-mono">{field.path}</code>
        {field.hint ? ` · ${field.hint}` : ""}
      </>
    );

    if (field.kind === "enum") {
      const options = field.options ?? [];
      const selected = options.findIndex((o) => o.value === value);
      return (
        <Field key={field.path} label={label} hint={hint}>
          {(id) => (
            <Select
              id={id}
              value={selected === -1 ? UNSET : String(selected)}
              onChange={(e) => edit(field, e.target.value === UNSET ? undefined : options[Number(e.target.value)].value)}
            >
              {field.default === undefined && <option value={UNSET}>Not set</option>}
              {options.map((o, i) => (
                <option key={String(o.value)} value={i}>
                  {o.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      );
    }

    if (field.kind === "number") {
      return (
        <Field key={field.path} label={label} hint={hint}>
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              className="max-w-40"
              value={asText(value)}
              placeholder={field.default === undefined ? "Not set" : undefined}
              onChange={(e) => {
                const raw = e.target.value.trim();
                edit(field, raw === "" ? undefined : Number.isFinite(Number(raw)) ? Number(raw) : raw);
              }}
            />
          )}
        </Field>
      );
    }

    if (field.kind === "textarea") {
      return (
        <div key={field.path} className="sm:col-span-2">
          <Field label={label} hint={hint}>
            {(id) => (
              <textarea
                id={id}
                rows={5}
                value={asText(value)}
                onChange={(e) => edit(field, e.target.value === "" ? undefined : e.target.value)}
                className="w-full rounded-md border border-border bg-surface px-2.5 py-2 text-sm placeholder:text-muted"
                placeholder="Not set"
              />
            )}
          </Field>
        </div>
      );
    }

    return (
      <Field key={field.path} label={label} hint={hint}>
        {(id) => (
          <Input id={id} value={asText(value)} placeholder="Not set" onChange={(e) => edit(field, e.target.value === "" ? undefined : e.target.value)} />
        )}
      </Field>
    );
  };

  const shownGroups = GROUPS.map((group) => ({ group, fields: INTERFACE_FIELDS.filter((f) => f.group === group && visible(f)) })).filter((g) => g.fields.length);

  return (
    <Card
      flush
      title="Interface"
      description="What users see and may do in LibreChat. Switches show what LibreChat does today, including its defaults for keys the file does not set."
      actions={
        <div className="w-48">
          <Input type="search" aria-label="Filter settings" placeholder="Filter settings" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
      }
    >
      <div className="divide-y divide-border">
        {shownGroups.map(({ group, fields }) => {
          const toggles = fields.filter((f) => f.kind === "boolean");
          const others = fields.filter((f) => f.kind !== "boolean");
          return (
            <section key={group} className="p-4">
              <h3 className="mb-2 text-sm font-medium">{group}</h3>
              {toggles.length > 0 && <div className="grid gap-x-6 sm:grid-cols-2">{toggles.map(control)}</div>}
              {others.length > 0 && <div className={`grid gap-4 sm:grid-cols-2 ${toggles.length ? "mt-3" : ""}`}>{others.map(control)}</div>}
            </section>
          );
        })}
        {!shownGroups.length && <p className="p-4 text-sm text-muted">No setting matches &quot;{filter}&quot;.</p>}
      </div>
      <p className="border-t border-border px-4 py-2 text-xs text-muted">
        Permission switches (prompts, agents, sharing…) seed LibreChat&apos;s role permissions at startup. Other keys of the <code className="font-mono">interface</code> section stay as they are in the file.
      </p>
      <FormActions dirty={dirty} invalid={invalid} onReset={() => setEdits({})} onReview={() => next !== null && propose(() => next, "interface settings")} />
    </Card>
  );
}
