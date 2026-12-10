"use client";

import { Check, RotateCw } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { ApiError, api, useApi } from "@/lib/client";
import { validateConfig, type ConfigIssue } from "@/lib/config-schema";
import { useLocalFlag } from "@/lib/hooks";
import { DiffView } from "./diff-view";
import { RestartServiceButton } from "./restart";
import { useToast } from "./toast";
import { Badge, Button, Modal, Notice } from "./ui";

/** What GET /api/config returns. */
export type ConfigFile = {
  text: string;
  hash: string;
  modifiedAt: string | null;
  exists: boolean;
  issues: ConfigIssue[];
  backups: Array<{ name: string; size: number; createdAt: string }>;
};

export type ConfigSaveResult = { hash: string; backup: string | null; changed: boolean; text: string };

/** Set after a save and cleared by a restart, so the reminder follows the admin from page to page. */
const RESTART_KEY = "librepanel:config-needs-restart";

/** Validation results as rows: what kind, what is wrong, and the line it is on. */
export function IssueList({ issues }: { issues: ConfigIssue[] }) {
  if (!issues.length) {
    return (
      <p className="flex items-center gap-2 text-sm">
        <Check className="size-4 shrink-0 text-ok" strokeWidth={2.5} aria-hidden />
        Valid. No problems found.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border text-sm">
      {issues.map((issue, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 py-2 first:pt-0 last:pb-0">
          <Badge tone={issue.level === "error" ? "danger" : "warn"}>{issue.level === "error" ? "Error" : "Warning"}</Badge>
          <span className="min-w-0 flex-1 basis-48 wrap-anywhere">{issue.message}</span>
          {issue.line ? <span className="tabular shrink-0 font-mono text-xs text-muted">line {issue.line}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Saved, not yet live": LibreChat reads librechat.yaml only when it starts, and
 * a redeploy does not restart a service whose compose definition is unchanged,
 * so the fix is to restart the librechat container.
 */
export function RestartNotice() {
  const [needsRestart, setNeedsRestart] = useLocalFlag(RESTART_KEY);
  if (!needsRestart) return null;
  return (
    <Notice
      tone="accent"
      title="Saved, not yet live"
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="sm" onClick={() => setNeedsRestart(false)}>
            Dismiss
          </Button>
          <RestartServiceButton service="librechat" label="Restart LibreChat" size="sm" onDone={() => setNeedsRestart(false)} />
        </div>
      }
    >
      LibreChat reads librechat.yaml only when it starts. Restart it to apply your changes; chats in progress are interrupted for a few seconds.
    </Notice>
  );
}

/** Lets a page mark or clear the restart reminder itself. */
export function useNeedsRestart() {
  return useLocalFlag(RESTART_KEY);
}

/**
 * The one review step every librechat.yaml change goes through: a diff against
 * the file on disk, the validation result, then PUT /api/config. A stale hash
 * (409) and a rejected file (422) are shown here and nothing is written.
 */
export function ConfigSaveDialog({
  open,
  title = "Review changes to librechat.yaml",
  baseText,
  baseHash,
  proposed,
  onClose,
  onSaved,
  onReload,
}: {
  open: boolean;
  title?: string;
  /** The file as loaded from disk, and its hash. */
  baseText: string;
  baseHash: string | null;
  proposed: string;
  onClose: () => void;
  onSaved: (result: ConfigSaveResult) => void;
  /** Called when the admin asks to load the newer version after a conflict. */
  onReload: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ message: string; conflict: boolean; issues: ConfigIssue[] } | null>(null);
  const [, setNeedsRestart] = useLocalFlag(RESTART_KEY);
  const validation = useMemo(() => validateConfig(proposed), [proposed]);

  const close = () => {
    if (saving) return;
    setFailure(null);
    onClose();
  };

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      const result = await api<Omit<ConfigSaveResult, "text">>("/api/config", {
        method: "PUT",
        body: { text: proposed, expectedHash: baseHash ?? undefined },
      });
      if (result.changed) setNeedsRestart(true);
      onSaved({ ...result, text: proposed.replace(/\r\n/g, "\n").replace(/\n*$/, "\n") });
    } catch (e) {
      const details = e instanceof ApiError && e.details && typeof e.details === "object" ? (e.details as { issues?: ConfigIssue[] }) : null;
      setFailure({
        message: e instanceof Error ? e.message : String(e),
        conflict: e instanceof ApiError && e.status === 409,
        issues: Array.isArray(details?.issues) ? details.issues : [],
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      size="xl"
      footer={
        <>
          <Button onClick={close} disabled={saving}>
            Cancel
          </Button>
          {failure?.conflict ? (
            <Button
              variant="primary"
              onClick={() => {
                setFailure(null);
                onReload();
              }}
            >
              <RotateCw aria-hidden /> Load the new version
            </Button>
          ) : (
            <Button variant="primary" onClick={save} loading={saving} disabled={!validation.ok}>
              Save file
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3">
        <DiffView before={baseText} after={proposed} />
        {validation.issues.length > 0 && <IssueList issues={validation.issues} />}
        {!validation.ok && <p className="text-[13px] text-danger">This would not be a valid config, so it cannot be saved.</p>}
        <p className="text-xs text-muted">
          The current file is copied to the backups folder first. Nothing changes in LibreChat until it restarts.
        </p>
        {failure && (
          <div role="alert" className="space-y-2 rounded-lg bg-danger/12 px-3 py-2 text-[13px]">
            <p className="text-danger">{failure.message}</p>
            {failure.conflict && <p>Nothing was written. Load the new version, then make your change again.</p>}
            {failure.issues.length > 0 && <IssueList issues={failure.issues} />}
          </div>
        )}
      </div>
    </Modal>
  );
}

export type Propose = (next: () => string, what: string) => void;

/**
 * Loads librechat.yaml and gives a page `propose(next, what)`: it computes the
 * new text, and unless nothing changed opens the review dialog. Render `dialog`
 * once somewhere in the page.
 */
export function useConfigEditor() {
  const toast = useToast();
  const { data: file, error, loading, reload } = useApi<ConfigFile>("/api/config");
  const [pending, setPending] = useState<{ text: string; what: string } | null>(null);

  const propose = useCallback<Propose>(
    (next, what) => {
      if (!file) return;
      let text: string;
      try {
        text = next();
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), "error");
        return;
      }
      if (text === file.text) {
        toast("Nothing to change: the file already says that.", "info");
        return;
      }
      setPending({ text, what });
    },
    [file, toast],
  );

  const dialog = (
    <ConfigSaveDialog
      open={pending !== null}
      title={pending ? `Review: ${pending.what}` : undefined}
      baseText={file?.text ?? ""}
      baseHash={file?.exists ? file.hash : null}
      proposed={pending?.text ?? ""}
      onClose={() => setPending(null)}
      onReload={() => {
        setPending(null);
        reload();
      }}
      onSaved={(result) => {
        setPending(null);
        toast(result.backup ? `Saved. Previous version kept as ${result.backup}` : result.changed ? "Saved" : "Nothing changed");
        reload();
      }}
    />
  );

  return { file, error, loading, reload, propose, dialog };
}
