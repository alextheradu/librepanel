"use client";

import { useState } from "react";
import { EmptyState } from "./ui";

export type BarDatum = { label: string; value: number; detail?: string };

/**
 * Rounds up to an even step of a power of ten so the axis ends on a readable
 * number. Even steps keep the halfway tick exact at the same precision: with a
 * top of 0.025 a two-decimal money format labels the ticks $0.03 and $0.01.
 */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 6, 8, 10].find((m) => m * pow >= value) ?? 10;
  return step * pow;
}

/**
 * Single-series column chart: one hue, bars anchored to the baseline with
 * slightly rounded tops, recessive gridlines, per-bar hover tooltip, and the
 * same numbers available as a table underneath.
 */
export function BarChart({
  data,
  format,
  valueLabel,
  height = 180,
}: {
  data: BarDatum[];
  format: (value: number) => string;
  valueLabel: string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const hasData = data.some((d) => d.value > 0);
  const ticks = [1, 0.5, 0];
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));
  const active = hover !== null ? data[hover] : null;
  // A 2px gap between bars. Long ranges leave each bar only a few pixels, so the gap narrows, then goes.
  const column = data.length <= 60 ? "px-px" : data.length <= 120 ? "pl-px" : "";
  const bar = data.length <= 60 ? "rounded-t-[3px]" : data.length <= 120 ? "rounded-t-[1px]" : "";

  if (!hasData) {
    return (
      <EmptyState title={`No ${valueLabel.toLowerCase()} in this period`}>
        Each day with {valueLabel.toLowerCase()} gets a bar here.
      </EmptyState>
    );
  }

  return (
    <div>
      <div className="flex gap-2">
        <div className="tabular relative w-14 shrink-0 text-right text-[11px] text-muted" style={{ height }} aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - t) * 100}%` }}>
              {format(max * t)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1" style={{ height }} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <div
              key={t}
              className={`absolute inset-x-0 border-t ${t === 0 ? "border-border-strong" : "border-border"}`}
              style={{ top: `${(1 - t) * 100}%` }}
              aria-hidden
            />
          ))}
          <div className="absolute inset-0 flex items-end" role="img" aria-label={`${valueLabel} per day, ${data.length} days. Full values are in the table below.`}>
            {data.map((d, i) => (
              // The whole column is the hit target, so short bars are still easy to hover.
              <div
                key={d.label}
                className={`flex h-full min-w-0 flex-1 items-end justify-center ${column}`}
                onMouseEnter={() => setHover(i)}
              >
                <div
                  className={`w-full max-w-10 bg-series-1 transition-opacity duration-150 ${bar} ${hover !== null && hover !== i ? "opacity-45" : ""}`}
                  style={{ height: d.value > 0 ? `max(2px, ${(d.value / max) * 100}%)` : 0 }}
                />
              </div>
            ))}
          </div>
          {active && hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg bg-elevated px-2.5 py-1.5 text-xs whitespace-nowrap shadow-pop"
              style={{ left: `clamp(4rem, ${((hover + 0.5) / data.length) * 100}%, calc(100% - 4rem))` }}
            >
              <div className="tabular text-muted">{active.label}</div>
              <div className="tabular text-[13px] font-semibold">{format(active.value)}</div>
              {active.detail && <div className="tabular text-muted">{active.detail}</div>}
            </div>
          )}
        </div>
      </div>
      <div className="tabular mt-1.5 ml-16 flex text-[11px] text-muted" aria-hidden>
        {data.map((d, i) => (
          <span key={d.label} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">
            {i % labelEvery === 0 ? d.label.slice(5) : ""}
          </span>
        ))}
      </div>
      <details className="mt-3 text-xs">
        <summary className="w-fit cursor-pointer rounded-sm text-muted transition-colors hover:text-text">View as table</summary>
        <div className="mt-2 max-h-56 overflow-y-auto rounded-lg bg-surface-2">
          <table className="w-full">
            <thead className="sticky top-0 bg-surface-2 text-muted">
              <tr>
                <th scope="col" className="px-3 py-1.5 text-left font-medium shadow-[inset_0_-1px_0_var(--border)]">Day (UTC)</th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium shadow-[inset_0_-1px_0_var(--border)]">{valueLabel}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.map((d) => (
                <tr key={d.label}>
                  <td className="tabular px-3 py-1.5">{d.label}</td>
                  <td className="tabular px-3 py-1.5 text-right">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
