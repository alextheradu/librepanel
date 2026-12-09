"use client";

import { useMemo, useState } from "react";
import { RATE_LIMIT_GROUPS, readRateLimits, setRateLimits } from "@/lib/config-schema";
import type { Propose } from "./config-save";
import { FormActions } from "./settings-shared";
import { Card, Input } from "./ui";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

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

  return (
    <Card flush title="Rate limits" description="How many requests of each kind LibreChat accepts per time window. An empty box leaves LibreChat's built-in limit in place.">
      <div className="divide-y divide-border">
        {RATE_LIMIT_GROUPS.map((group) => (
          <fieldset key={group.key} className="grid gap-3 p-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
            <div>
              <legend className="text-sm font-medium">{group.label}</legend>
              <p className="text-xs text-muted">{group.hint}</p>
              <code className="font-mono text-xs text-muted">rateLimits.{group.key}</code>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {group.fields.map((field) => {
                const key = `${group.key}.${field.key}`;
                const changed = draft[key] !== initial[key];
                return (
                  <label key={key} className="space-y-1 text-xs">
                    <span className={`block ${changed ? "font-medium text-warn" : "text-muted"}`}>
                      {field.label}
                      {changed ? " (changed)" : ""}
                    </span>
                    <Input inputMode="numeric" value={draft[key]} placeholder="Default" onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      <FormActions dirty={dirty} invalid={invalid} onReset={() => setDraft(initial)} onReview={() => next !== null && propose(() => next, "rate limits")} />
    </Card>
  );
}
