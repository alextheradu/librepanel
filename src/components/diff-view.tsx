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
    return <p className="rounded-md border border-border px-3 py-2 text-sm text-muted">No changes.</p>;
  }

  const added = hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith("+")).length, 0);
  const removed = hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith("-")).length, 0);

  return (
    <div className="overflow-hidden rounded-md border border-border">
      <div className="border-b border-border bg-surface-2 px-3 py-1.5 text-xs text-muted">
        <span className="text-ok">+{added}</span> <span className="text-danger">−{removed}</span> lines
      </div>
      <div className="max-h-[50vh] overflow-auto font-mono text-xs leading-5">
        {hunks.map((hunk, h) => (
          <div key={h}>
            <div className="bg-surface-2 px-3 text-muted">
              @@ line {hunk.oldStart} @@
            </div>
            {hunk.lines.map((line, i) => {
              const kind = line[0];
              if (kind === "\\") return null;
              return (
                <div
                  key={i}
                  className={`flex whitespace-pre ${
                    kind === "+" ? "bg-ok/15" : kind === "-" ? "bg-danger/15" : ""
                  }`}
                >
                  <span className={`w-6 shrink-0 text-center select-none ${kind === "+" ? "text-ok" : kind === "-" ? "text-danger" : "text-muted"}`}>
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
  );
}
