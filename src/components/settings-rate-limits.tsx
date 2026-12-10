"use client";

import { useMemo, useState } from "react";
import { RATE_LIMIT_GROUPS, readRateLimits, setRateLimits } from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { FormActions } from "./settings-shared";
import { Card, Input, Row } from "./ui";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const Edited = () => <span className="ml-2 text-xs font-medium text-warn">Edited</span>;

type LimitField = (typeof RATE_LIMIT_GROUPS)[number]["fields"][number];

/** What a pair of "max" and "window" fields limits, by the prefix their keys share. */
const SCOPE_LABELS: Record<string, string> = { ip: "Per IP address", user: "Per user" };

/**
 * The rows of a group. A count and the window it applies to are one setting
 * ("20 requests every 5 minutes"), so `xMax` and `xWindowInMinutes` share a row.
 */
function rowsOf(fields: LimitField[]): Array<{ label: string; max?: LimitField; window?: LimitField; single?: LimitField }> {
  const rows: Array<{ label: string; max?: LimitField; window?: LimitField; single?: LimitField }> = [];
  const paired = new Set<string>();
  for (const field of fields) {
    if (paired.has(field.key)) continue;
    const scope = field.key.endsWith("Max") ? field.key.slice(0, -3) : null;
    const window = scope ? fields.find((f) => f.key === `${scope}WindowInMinutes`) : undefined;
    if (scope && window) {
      paired.add(window.key);
      rows.push({ label: SCOPE_LABELS[scope] ?? field.label, max: field, window });
    } else {
      rows.push({ label: field.label, single: field });
    }
  }
  return rows;
}

function draftOf(text: string): Record<string, string> {
  const section = readRateLimits(text);
  const draft: Record<string, string> = {};
  for (const group of RATE_LIMIT_GROUPS) {
    const values = isRecord(section[group.key]) ? (section[group.key] as Record<string, unknown>) : {};
    for (const field of group.fields) {
      const value = values[field.key];
      draft[`${group.key}.${field.key}`] = typeof value === "number" ? String(value) : "";
    }
  }
  return draft;
}

export function RateLimitSettings({ text, propose }: { text: string; propose: Propose }) {
  const initial = useMemo(() => draftOf(text), [text]);
  const [draft, setDraft] = useState(initial);

  const { values, invalid } = useMemo(() => {
    const values: Record<string, number | undefined> = {};
    let invalid: string | null = null;
    for (const group of RATE_LIMIT_GROUPS) {
      for (const field of group.fields) {
        const key = `${group.key}.${field.key}`;
        const raw = draft[key].trim();
        if (raw === "") {
          values[key] = undefined;
          continue;
        }
        const n = Number(raw);
        const problem = !Number.isFinite(n) || n < 0
          ? "must be a number of 0 or more"
          : field.integer && !Number.isInteger(n)
            ? "must be a whole number"
            : field.positive && n <= 0
              ? "must be above 0"
              : field.min !== undefined && n < field.min
                ? `must be at least ${field.min}`
                : null;
        if (problem) invalid ??= `${group.label}, ${field.label.toLowerCase()}: ${problem}.`;
        else values[key] = n;
      }
    }
    return { values, invalid };
  }, [draft]);

  const next = useMemo(() => {
    if (invalid) return null;
    try {
      return setRateLimits(text, values);
    } catch {
      return null;
    }
  }, [text, values, invalid]);
  const dirty = next !== null ? next !== text : JSON.stringify(draft) !== JSON.stringify(initial);

  const box = (groupKey: string, groupLabel: string, field: LimitField) => {
    const key = `${groupKey}.${field.key}`;
    return (
      <div className="w-24">
        <Input
          aria-label={`${groupLabel}: ${field.label}`}
          inputMode="numeric"
          className="text-right tabular"
          value={draft[key]}
          placeholder="Default"
          onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        />
      </div>
    );
  };
  const changed = (groupKey: string, ...fields: Array<LimitField | undefined>) =>
    fields.some((f) => f && draft[`${groupKey}.${f.key}`] !== initial[`${groupKey}.${f.key}`]);

  return (
    <div className="space-y-6">
      <p className="max-w-[68ch] px-1 text-[13px] text-muted">
        How many requests of each kind LibreChat accepts per time window. An empty box leaves LibreChat&apos;s built-in limit in place.
      </p>

      {RATE_LIMIT_GROUPS.map((group) => (
        <Card
          key={group.key}
          flush
          title={group.label}
          description={group.hint}
          actions={<code className="font-mono text-xs text-muted">rateLimits.{group.key}</code>}
        >
          <div className="inset-rows">
            {rowsOf(group.fields).map((row) => (
              <Row
                key={(row.max ?? row.single)?.key}
                label={
                  <>
                    {row.label}
                    {changed(group.key, row.max, row.window, row.single) && <Edited />}
                  </>
                }
              >
                {row.max && row.window ? (
                  <>
                    {box(group.key, group.label, row.max)}
                    <span className="text-[13px] text-muted">every</span>
                    {box(group.key, group.label, row.window)}
                    <span className="text-[13px] text-muted">min</span>
                  </>
                ) : (
                  row.single && box(group.key, group.label, row.single)
                )}
              </Row>
            ))}
          </div>
        </Card>
      ))}

      <div className={`rounded-xl [&>div]:border-t-0 ${dirty ? "sticky bottom-4 z-20 bg-elevated shadow-pop" : "bg-surface"}`}>
        <FormActions dirty={dirty} invalid={invalid} onReset={() => setDraft(initial)} onReview={() => next !== null && propose(() => next, "rate limits")} />
      </div>
    </div>
  );
}
