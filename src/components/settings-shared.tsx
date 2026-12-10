"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import { Button, IconButton, Input, Segmented, Switch } from "./ui";

/** Small form pieces shared by the Settings and Models pages. */

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
  changed,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
  /** Marks a value that differs from what is on disk. */
  changed?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <label htmlFor={id} className="min-w-0 cursor-pointer text-sm">
        <span>{label}</span>
        {changed && <span className="ml-2 text-xs font-medium text-warn">Edited</span>}
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </label>
      <Switch id={id} checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

/** Tabs kept in the URL hash, so a section can be linked to (for example /settings#mcp). */
export function useHashTab<T extends string>(tabs: readonly T[], fallback: T): [T, (tab: T) => void] {
  const hash = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("hashchange", onChange);
      return () => window.removeEventListener("hashchange", onChange);
    },
    () => window.location.hash.slice(1),
    () => "",
  );
  const tab = (tabs as readonly string[]).includes(hash) ? (hash as T) : fallback;
  const setTab = (next: T) => {
    window.history.replaceState(null, "", `#${next}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };
  return [tab, setTab];
}

export function TabBar<T extends string>({
  tabs,
  active,
  onChange,
  label,
}: {
  tabs: Array<{ id: T; label: string }>;
  active: T;
  onChange: (tab: T) => void;
  label: string;
}) {
  return (
    <div className="mb-5">
      <Segmented items={tabs} value={active} onChange={onChange} label={label} />
    </div>
  );
}

/** A list of short strings shown as removable chips, with an input to add more. */
export function ChipList({
  values,
  onChange,
  placeholder,
  addLabel = "Add",
  mono = false,
  normalize = (v) => v.trim(),
  emptyText,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  addLabel?: string;
  mono?: boolean;
  normalize?: (value: string) => string;
  emptyText?: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const items = draft.split(/[\s,]+/).map(normalize).filter(Boolean);
    if (!items.length) return;
    onChange([...values, ...items.filter((v, i) => !values.includes(v) && items.indexOf(v) === i)]);
    setDraft("");
  };
  return (
    <div className="space-y-2">
      {values.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {values.map((v) => (
            <li key={v} className={`inline-flex h-7 items-center gap-0.5 rounded-full bg-fill pr-1 pl-2.5 text-xs ${mono ? "font-mono" : ""}`}>
              {v}
              <button
                type="button"
                aria-label={`Remove ${v}`}
                onClick={() => onChange(values.filter((x) => x !== v))}
                className="pressable grid size-5 place-items-center rounded-full text-muted hover:bg-fill-strong hover:text-danger"
              >
                <X className="size-3" strokeWidth={2.5} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        emptyText && <p className="text-xs text-muted">{emptyText}</p>
      )}
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
          spellCheck={false}
          className={`max-w-xs ${mono ? "font-mono" : ""}`}
        />
        <Button onClick={add} disabled={!draft.trim()}>
          <Plus aria-hidden /> {addLabel}
        </Button>
      </div>
    </div>
  );
}

export type KeyValueRow = { key: string; value: string };

export const rowsOf = (record: Record<string, string>): KeyValueRow[] => Object.entries(record).map(([key, value]) => ({ key, value }));
export const recordOf = (rows: KeyValueRow[]): Record<string, string> =>
  Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));

/** Name/value rows for headers and environment variables. */
export function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
}: {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
}) {
  const set = (i: number, patch: Partial<KeyValueRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] gap-2">
          <Input aria-label="Name" value={row.key} onChange={(e) => set(i, { key: e.target.value })} placeholder={keyPlaceholder} spellCheck={false} className="font-mono" />
          <Input aria-label="Value" value={row.value} onChange={(e) => set(i, { value: e.target.value })} placeholder={valuePlaceholder} spellCheck={false} className="font-mono" />
          <IconButton label="Remove row" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <X />
          </IconButton>
        </div>
      ))}
      <Button size="sm" onClick={() => onChange([...rows, { key: "", value: "" }])}>
        <Plus aria-hidden /> {addLabel}
      </Button>
    </div>
  );
}

/** Up/down buttons for a row in an ordered list. */
export function MoveButtons({ index, count, onMove, label }: { index: number; count: number; onMove: (from: number, to: number) => void; label: string }) {
  const cls = "pressable grid size-7 place-items-center rounded-full text-muted hover:bg-fill hover:text-text disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <>
      <button type="button" aria-label={`Move ${label} up`} title="Move up" disabled={index === 0} onClick={() => onMove(index, index - 1)} className={cls}>
        <ArrowUp className="size-4" />
      </button>
      <button type="button" aria-label={`Move ${label} down`} title="Move down" disabled={index === count - 1} onClick={() => onMove(index, index + 1)} className={cls}>
        <ArrowDown className="size-4" />
      </button>
    </>
  );
}

/** A value that looks like a pasted secret rather than a `${ENV_VAR}` reference. */
export function looksLikeLiteralSecret(name: string, value: string): boolean {
  if (!value.trim() || value.includes("${")) return false;
  return /key|secret|token|password|authorization|bearer/i.test(`${name} ${value}`) && value.replace(/^Bearer\s+/i, "").length >= 12;
}

/** The footer every settings form ends with. */
export function FormActions({ dirty, invalid, onReset, onReview }: { dirty: boolean; invalid?: string | null; onReset: () => void; onReview: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
      {invalid && <p className="mr-auto text-xs text-danger">{invalid}</p>}
      {!invalid && <p className="mr-auto text-xs text-muted">{dirty ? "Unsaved changes" : "No changes"}</p>}
      <Button onClick={onReset} disabled={!dirty}>
        Reset
      </Button>
      <Button variant="primary" onClick={onReview} disabled={!dirty || Boolean(invalid)}>
        Review and save
      </Button>
    </div>
  );
}
