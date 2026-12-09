"use client";

import { useState } from "react";

export type BarDatum = { label: string; value: number; detail?: string };

/** Rounds up to 1, 2, 2.5 or 5 times a power of ten so the axis ends on a readable number. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * pow >= value) ?? 10;
  return step * pow;
}

/**
 * Single-series column chart: one hue, thin bars anchored to the baseline with
 * rounded data ends, recessive gridlines, per-bar hover tooltip, and the same
 * numbers available as a table underneath.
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

  if (!hasData) {
    return <p className="py-10 text-center text-sm text-muted">No {valueLabel.toLowerCase()} in this period.</p>;
  }

  return (
    <div>
      <div className="flex gap-2">
        <div className="relative w-14 shrink-0 text-right text-[11px] text-muted tabular" style={{ height }} aria-hidden>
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
              className={`absolute inset-x-0 border-t ${t === 0 ? "border-border" : "border-dashed border-border/60"}`}
              style={{ top: `${(1 - t) * 100}%` }}
              aria-hidden
            />
          ))}
          <div className="absolute inset-0 flex items-end" role="img" aria-label={`${valueLabel} per day, ${data.length} days. Full values are in the table below.`}>
            {data.map((d, i) => (
              // The whole column is the hit target, so short bars are still easy to hover.
              <div
                key={d.label}
                className="flex h-full min-w-0 flex-1 items-end px-px"
                onMouseEnter={() => setHover(i)}
              >
                <div
                  className={`w-full rounded-t-[4px] bg-series-1 transition-opacity ${hover !== null && hover !== i ? "opacity-45" : ""}`}
                  style={{ height: d.value > 0 ? `max(2px, ${(d.value / max) * 100}%)` : 0 }}
                />
              </div>
            ))}
          </div>
          {active && hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg"
              style={{ left: `clamp(4rem, ${((hover + 0.5) / data.length) * 100}%, calc(100% - 4rem))` }}
            >
              <div className="text-muted">{active.label}</div>
              <div className="font-semibold tabular">{format(active.value)}</div>
              {active.detail && <div className="text-muted">{active.detail}</div>}
            </div>
          )}
        </div>
      </div>
      <div className="mt-1.5 ml-16 flex text-[11px] text-muted" aria-hidden>
        {data.map((d, i) => (
          <span key={d.label} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">
            {i % labelEvery === 0 ? d.label.slice(5) : ""}
          </span>
        ))}
      </div>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-muted hover:text-text">View as table</summary>
        <div className="mt-2 max-h-56 overflow-y-auto rounded-md border border-border">
          <table className="w-full">
            <thead className="sticky top-0 bg-surface-2 text-muted">
              <tr>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">Day (UTC)</th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">{valueLabel}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.map((d) => (
                <tr key={d.label}>
                  <td className="px-3 py-1">{d.label}</td>
                  <td className="px-3 py-1 text-right tabular">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
