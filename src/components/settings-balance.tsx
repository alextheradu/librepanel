"use client";

import { useMemo, useState } from "react";
import { REFILL_INTERVAL_UNITS, readBalanceConfig, setBalanceConfig, type BalanceForm } from "@/lib/config-schema";
import { creditsToUsd, formatNumber, usdToCredits } from "@/lib/money";
import type { Propose } from "./config-save";
import { FormActions, Toggle } from "./settings-shared";
import { Card, Field, Input, Notice, Select } from "./ui";

type Draft = {
  enabled: boolean;
  startUsd: string;
  autoRefillEnabled: boolean;
  intervalValue: string;
  intervalUnit: string;
  refillUsd: string;
};

const usdText = (credits: number) => String(creditsToUsd(credits));

function draftOf(text: string): Draft {
  const b = readBalanceConfig(text);
  return {
    enabled: b.enabled,
    startUsd: usdText(b.startBalance),
    autoRefillEnabled: b.autoRefillEnabled,
    intervalValue: String(b.refillIntervalValue),
    intervalUnit: b.refillIntervalUnit,
    refillUsd: usdText(b.refillAmount),
  };
}

const dollars = (raw: string): number | null => {
  const n = Number(raw);
  return raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
};

export function BalanceSettings({ text, propose }: { text: string; propose: Propose }) {
  const [draft, setDraft] = useState(() => draftOf(text));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const current = useMemo(() => readBalanceConfig(text), [text]);

  const startUsd = dollars(draft.startUsd);
  const refillUsd = dollars(draft.refillUsd);
  const interval = Number(draft.intervalValue);
  const intervalOk = draft.intervalValue.trim() !== "" && Number.isFinite(interval) && interval > 0;
  const invalid =
    startUsd === null
      ? "Start balance must be a dollar amount of 0 or more."
      : refillUsd === null
        ? "Refill amount must be a dollar amount of 0 or more."
        : !intervalOk
          ? "The refill interval must be a number above 0."
          : current.refillMode === "reset" && !Number.isInteger(interval)
            ? "With refillMode: reset the interval must be a whole number."
            : null;

  const next = useMemo(() => {
    if (invalid || startUsd === null || refillUsd === null) return null;
    const values: BalanceForm = {
      enabled: draft.enabled,
      startBalance: usdToCredits(startUsd),
      autoRefillEnabled: draft.autoRefillEnabled,
      refillIntervalValue: interval,
      refillIntervalUnit: draft.intervalUnit,
      refillAmount: usdToCredits(refillUsd),
    };
    try {
      return setBalanceConfig(text, values);
    } catch {
      return null;
    }
  }, [text, draft, invalid, startUsd, refillUsd, interval]);
  const dirty = next !== null ? next !== text : JSON.stringify(draft) !== JSON.stringify(draftOf(text));

  return (
    <Card flush title="Balance" description="Whether LibreChat charges usage against a per-user balance, and what new users start with.">
      <div className="space-y-5 p-4">
        <Toggle
          checked={draft.enabled}
          onChange={(enabled) => set({ enabled })}
          label="Enforce balances"
          hint="Off: usage is still recorded, but nobody is blocked for running out. On: a user with no credits cannot send messages."
          changed={draft.enabled !== current.enabled}
        />
        {draft.enabled && !current.enabled && (
          <Notice tone="warn" title="Existing users may be locked out">
            Turning this on applies to everyone at the next restart. Users with no balance record get the start balance on their next request; anyone already at zero is blocked until you top them up on the Users page.
          </Notice>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Start balance (USD)"
            hint={startUsd === null ? undefined : `${formatNumber(usdToCredits(startUsd))} credits. Given to each new user once.`}
            error={startUsd === null ? "Enter an amount like 2 or 0.50" : null}
          >
            {(id) => <Input id={id} inputMode="decimal" value={draft.startUsd} onChange={(e) => set({ startUsd: e.target.value })} className="max-w-40" />}
          </Field>
        </div>

        <div className="space-y-3">
          <Toggle
            checked={draft.autoRefillEnabled}
            onChange={(autoRefillEnabled) => set({ autoRefillEnabled })}
            label="Refill balances automatically"
            hint={
              current.refillMode === "reset"
                ? "This file sets refillMode: reset, so each period replaces the balance with the refill amount."
                : "Adds the refill amount to a user's balance once the interval has passed since their last refill."
            }
            changed={draft.autoRefillEnabled !== current.autoRefillEnabled}
          />
          <div className={`grid gap-4 sm:grid-cols-3 ${draft.autoRefillEnabled ? "" : "opacity-60"}`}>
            <Field
              label="Refill amount (USD)"
              hint={refillUsd === null ? undefined : `${formatNumber(usdToCredits(refillUsd))} credits`}
              error={refillUsd === null ? "Enter an amount like 1 or 0.25" : null}
            >
              {(id) => <Input id={id} inputMode="decimal" value={draft.refillUsd} onChange={(e) => set({ refillUsd: e.target.value })} />}
            </Field>
            <Field label="Every" error={intervalOk ? null : "Enter a number above 0"}>
              {(id) => <Input id={id} inputMode="numeric" value={draft.intervalValue} onChange={(e) => set({ intervalValue: e.target.value })} />}
            </Field>
            <Field label="Unit">
              {(id) => (
                <Select id={id} value={draft.intervalUnit} onChange={(e) => set({ intervalUnit: e.target.value })}>
                  {REFILL_INTERVAL_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        </div>
        <p className="text-xs text-muted">1,000,000 credits = $1. Amounts are stored in credits in the file.</p>
      </div>
      <FormActions dirty={dirty} invalid={invalid} onReset={() => setDraft(draftOf(text))} onReview={() => next !== null && propose(() => next, "balance settings")} />
    </Card>
  );
}
