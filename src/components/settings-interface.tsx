"use client";

import { useId, useMemo, useState } from "react";
import { INTERFACE_FIELDS, interfaceValue, readInterface, setInterfaceValues, type InterfaceField } from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { FormActions, Toggle } from "./settings-shared";
import { Card, EmptyState, Input, Row, SearchInput, Select, Textarea } from "./ui";

const GROUPS = [...new Set(INTERFACE_FIELDS.map((f) => f.group))];
const UNSET = "__unset__";

/** A `Toggle` padded to line up with the `Row`s around it. */
const TOGGLE_ROW = "flex min-h-11 flex-col justify-center px-4 py-0.5";

const Edited = () => <span className="ml-2 text-xs font-medium text-warn">Edited</span>;

/** Text shown in an input for a value from the file. */
const asText = (value: unknown): string =>
  Array.isArray(value) ? value.join("\n") : value === undefined || value === null ? "" : String(value);

export function InterfaceSettings({ text, propose }: { text: string; propose: Propose }) {
  const section = useMemo(() => readInterface(text), [text]);
  /** Only what the admin touched, by dotted path; `undefined` means "remove the key". */
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  const [filter, setFilter] = useState("");
  const idBase = useId();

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
    const id = `${idBase}-${field.path}`;
    const hint = (
      <>
        <code className="font-mono">{field.path}</code>
        {field.hint ? ` · ${field.hint}` : ""}
      </>
    );

    if (field.kind === "boolean") {
      return (
        <div key={field.path} className={TOGGLE_ROW}>
          <Toggle checked={value === true} onChange={(v) => edit(field, v)} label={field.label} hint={hint} changed={touched} />
        </div>
      );
    }

    const label = (
      <>
        {field.label}
        {touched && <Edited />}
      </>
    );

    if (field.kind === "enum") {
      const options = field.options ?? [];
      const selected = options.findIndex((o) => o.value === value);
      return (
        <Row key={field.path} htmlFor={id} label={label} hint={hint}>
          <div className="w-72 sm:w-80">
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
          </div>
        </Row>
      );
    }

    if (field.kind === "number") {
      return (
        <Row key={field.path} htmlFor={id} label={label} hint={hint}>
          <div className="w-28">
            <Input
              id={id}
              inputMode="numeric"
              className="text-right tabular"
              value={asText(value)}
              placeholder={field.default === undefined ? "Not set" : undefined}
              onChange={(e) => {
                const raw = e.target.value.trim();
                edit(field, raw === "" ? undefined : Number.isFinite(Number(raw)) ? Number(raw) : raw);
              }}
            />
          </div>
        </Row>
      );
    }

    if (field.kind === "textarea") {
      // Long text does not fit beside its label, so this row stacks.
      return (
        <div key={field.path} className="px-4 py-2.5">
          <label htmlFor={id} className="block text-sm">
            {label}
          </label>
          <p className="mt-0.5 text-xs text-muted">{hint}</p>
          <Textarea
            id={id}
            rows={5}
            value={asText(value)}
            onChange={(e) => edit(field, e.target.value === "" ? undefined : e.target.value)}
            className="mt-2"
            placeholder="Not set"
          />
        </div>
      );
    }

    return (
      <Row key={field.path} htmlFor={id} label={label} hint={hint}>
        <div className="w-72 sm:w-80">
          <Input id={id} value={asText(value)} placeholder="Not set" onChange={(e) => edit(field, e.target.value === "" ? undefined : e.target.value)} />
        </div>
      </Row>
    );
  };

  const shownGroups = GROUPS.map((group) => ({ group, fields: INTERFACE_FIELDS.filter((f) => f.group === group && visible(f)) })).filter((g) => g.fields.length);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-1">
        <p className="min-w-0 flex-1 basis-64 text-[13px] text-muted">
          What users see and may do in LibreChat. Switches show what LibreChat does today, including its defaults for keys the file does not set.
        </p>
        <SearchInput className="w-full sm:w-56" aria-label="Filter settings" placeholder="Filter settings" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>

      {shownGroups.map(({ group, fields }) => (
        <Card key={group} flush title={group}>
          <div className="inset-rows">{fields.map(control)}</div>
        </Card>
      ))}
      {!shownGroups.length && (
        <Card flush>
          <EmptyState title={`No setting matches "${filter.trim()}"`}>Try part of a label or a key name, such as bookmarks.</EmptyState>
        </Card>
      )}

      <p className="px-1 text-xs text-muted">
        Permission switches (prompts, agents, sharing…) seed LibreChat&apos;s role permissions at startup. Other keys of the <code className="font-mono">interface</code> section stay as they are in the file.
      </p>

      <div className={`rounded-xl [&>div]:border-t-0 ${dirty ? "sticky bottom-4 z-20 bg-elevated shadow-pop" : "bg-surface"}`}>
        <FormActions dirty={dirty} invalid={invalid} onReset={() => setEdits({})} onReview={() => next !== null && propose(() => next, "interface settings")} />
      </div>
    </div>
  );
}
