"use client";

import { structuredPatch } from "diff";
import { useMemo } from "react";

/** Unified diff with three lines of context. Added/removed lines carry +/- markers, not just color. */
export function DiffView({ before, after }: { before: string; after: string }) {
  const hunks = useMemo(
    () => structuredPatch("current", "proposed", before, after, "", "", { context: 3 }).hunks,
    [before, after],
  );

  if (!hunks.length) {
    return <p className="rounded-lg bg-fill px-3 py-2 text-[13px] text-muted">No changes.</p>;
  }

  const added = hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith("+")).length, 0);
  const removed = hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith("-")).length, 0);

  return (
    <div className="overflow-hidden rounded-lg bg-fill">
      <p className="tabular border-b border-border px-3 py-1.5 text-xs text-muted">
        <span className="font-medium text-ok">+{added}</span> added, <span className="font-medium text-danger">−{removed}</span> removed
      </p>
      {/* Long lines scroll here; the inner block is as wide as the longest line so the tints reach the end. */}
      <div className="max-h-[50vh] overflow-auto font-mono text-xs leading-5">
        <div className="w-max min-w-full py-1">
          {hunks.map((hunk, h) => (
            <div key={h} className={h > 0 ? "mt-1 border-t border-border pt-1" : ""}>
              <div className="px-3 text-muted select-none">Line {hunk.oldStart}</div>
              {hunk.lines.map((line, i) => {
                const kind = line[0];
                if (kind === "\\") return null;
                return (
                  <div key={i} className={`flex whitespace-pre ${kind === "+" ? "bg-ok/12" : kind === "-" ? "bg-danger/12" : ""}`}>
                    <span className={`w-7 shrink-0 text-center font-semibold select-none ${kind === "+" ? "text-ok" : kind === "-" ? "text-danger" : ""}`}>
                      {kind === " " ? "" : kind}
                    </span>
                    <span className="pr-3">{line.slice(1) || " "}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
