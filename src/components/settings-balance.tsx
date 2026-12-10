"use client";

import { useId, useMemo, useState } from "react";
import { REFILL_INTERVAL_UNITS, readBalanceConfig, setBalanceConfig, type BalanceForm } from "@/lib/config-schema";
import { creditsToUsd, formatNumber, usdToCredits } from "@/lib/money";
import type { Propose } from "./config-save";
import { FormActions, Toggle } from "./settings-shared";
import { Card, Input, Notice, Row, Select } from "./ui";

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

/** A `Toggle` padded to line up with the `Row`s around it. */
const TOGGLE_ROW = "flex min-h-11 flex-col justify-center px-4 py-0.5";

const Edited = () => <span className="ml-2 text-xs font-medium text-warn">Edited</span>;

const dollars = (raw: string): number | null => {
  const n = Number(raw);
  return raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
};

export function BalanceSettings({ text, propose }: { text: string; propose: Propose }) {
  const [draft, setDraft] = useState(() => draftOf(text));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const current = useMemo(() => readBalanceConfig(text), [text]);
  const initial = useMemo(() => draftOf(text), [text]);
  const startId = useId();
  const refillId = useId();
  const intervalId = useId();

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

  // The refill fields only matter while auto-refill is on. They stay editable when one of them
  // is what blocks the save, so the admin can always fix it.
  const wholeInterval = current.refillMode !== "reset" || Number.isInteger(interval);
  const refillOff = !draft.autoRefillEnabled && refillUsd !== null && intervalOk && wholeInterval;
  const dependent = refillOff ? "text-muted" : "";

  return (
    <div className="space-y-6">
      <Card flush title="Balance" description="Whether LibreChat charges usage against a per-user balance, and what new users start with.">
        <div className="inset-rows">
          <div className={TOGGLE_ROW}>
            <Toggle
              checked={draft.enabled}
              onChange={(enabled) => set({ enabled })}
              label="Enforce balances"
              hint="Off: usage is still recorded, but nobody is blocked for running out. On: a user with no credits cannot send messages."
              changed={draft.enabled !== current.enabled}
            />
            {draft.enabled && !current.enabled && (
              <div className="pt-1 pb-2.5">
                <Notice tone="warn" title="Existing users may be locked out">
                  Turning this on applies to everyone at the next restart. Users with no balance record get the start balance on their next request; anyone already at zero is blocked until you top them up on the Users page.
                </Notice>
              </div>
            )}
          </div>
          <Row
            htmlFor={startId}
            label={
              <>
                Start balance
                {draft.startUsd !== initial.startUsd && <Edited />}
              </>
            }
            hint={
              startUsd === null ? (
                <span className="text-danger">Enter an amount like 2 or 0.50</span>
              ) : (
                `${formatNumber(usdToCredits(startUsd))} credits, given to each new user once.`
              )
            }
          >
            <span aria-hidden className="text-[13px] text-muted">$</span>
            <div className="w-28">
              <Input
                id={startId}
                aria-label="Start balance (USD)"
                aria-invalid={startUsd === null}
                inputMode="decimal"
                value={draft.startUsd}
                onChange={(e) => set({ startUsd: e.target.value })}
                className="text-right tabular"
              />
            </div>
          </Row>
        </div>
      </Card>

      <div className="space-y-2">
        <Card flush>
          <div className="inset-rows">
          <div className={TOGGLE_ROW}>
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
          </div>
          <Row
            className="pl-8 before:left-8"
            htmlFor={refillId}
            label={
              <span className={dependent}>
                Refill amount
                {draft.refillUsd !== initial.refillUsd && <Edited />}
              </span>
            }
            hint={
              refillUsd === null ? (
                <span className="text-danger">Enter an amount like 1 or 0.25</span>
              ) : (
                `${formatNumber(usdToCredits(refillUsd))} credits`
              )
            }
          >
            <span aria-hidden className="text-[13px] text-muted">$</span>
            <div className="w-28">
              <Input
                id={refillId}
                aria-label="Refill amount (USD)"
                aria-invalid={refillUsd === null}
                inputMode="decimal"
                disabled={refillOff}
                value={draft.refillUsd}
                onChange={(e) => set({ refillUsd: e.target.value })}
                className="text-right tabular"
              />
            </div>
          </Row>
          <Row
            className="pl-8 before:left-8"
            htmlFor={intervalId}
            label={
              <span className={dependent}>
                Refill every
                {(draft.intervalValue !== initial.intervalValue || draft.intervalUnit !== initial.intervalUnit) && <Edited />}
              </span>
            }
            hint={
              !intervalOk ? (
                <span className="text-danger">Enter a number above 0</span>
              ) : !wholeInterval ? (
                <span className="text-danger">Enter a whole number</span>
              ) : undefined
            }
          >
            <div className="w-20">
              <Input
                id={intervalId}
                aria-invalid={!intervalOk || !wholeInterval}
                inputMode="numeric"
                disabled={refillOff}
                value={draft.intervalValue}
                onChange={(e) => set({ intervalValue: e.target.value })}
                className="text-right tabular"
              />
            </div>
            <div className="w-28">
              <Select aria-label="Unit" disabled={refillOff} value={draft.intervalUnit} onChange={(e) => set({ intervalUnit: e.target.value })}>
                {REFILL_INTERVAL_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </div>
          </Row>
          </div>
        </Card>
        <p className="px-1 text-xs text-muted">1,000,000 credits = $1. Amounts are stored in credits in the file.</p>
      </div>

      <div className={`rounded-xl [&>div]:border-t-0 ${dirty ? "sticky bottom-4 z-20 bg-elevated shadow-pop" : "bg-surface"}`}>
        <FormActions dirty={dirty} invalid={invalid} onReset={() => setDraft(draftOf(text))} onReview={() => next !== null && propose(() => next, "balance settings")} />
      </div>
    </div>
  );
}
