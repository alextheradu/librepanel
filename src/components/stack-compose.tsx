"use client";

import { RotateCw } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { ApiError, api, formatDate, useApi } from "@/lib/client";
import { validateCompose, type ComposeIssue } from "@/lib/stack-shared";
import { DiffView } from "./diff-view";
import { RedeployButton } from "./redeploy";
import { useToast } from "./toast";
import { Button, Card, Modal, Notice, Spinner, Table, Td, Th } from "./ui";

const YamlEditor = dynamic(() => import("./yaml-editor"), {
  ssr: false,
  loading: () => <Spinner label="Loading editor" />,
});

type ComposeFile = {
  text: string;
  hash: string;
  issues: ComposeIssue[];
  services: string[];
  sourceType: string;
  backups: Array<{ name: string; size: number; createdAt: string }>;
};

function IssueList({ issues }: { issues: ComposeIssue[] }) {
  if (!issues.length) return <p className="text-sm text-ok">Valid. No problems found.</p>;
  return (
    <ul className="space-y-1.5 text-sm">
      {issues.map((issue, i) => (
        <li key={i} className={issue.level === "error" ? "text-danger" : "text-warn"}>
          <span className="font-medium">{issue.level === "error" ? "Error" : "Warning"}</span>
          {issue.line ? ` · line ${issue.line}` : ""}: <span className="text-text">{issue.message}</span>
        </li>
      ))}
    </ul>
  );
}

export function StackCompose() {
  const toast = useToast();
  const { data: file, error, loading, reload } = useApi<ComposeFile>("/api/stack/compose");
  const [text, setText] = useState<string | null>(null);
  /** Hash of the Dokploy version the editor buffer was loaded from. */
  const [baseHash, setBaseHash] = useState<string | null>(null);
  const [baseText, setBaseText] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [needsRedeploy, setNeedsRedeploy] = useState(false);
  const [backupDiff, setBackupDiff] = useState<{ name: string; text: string } | null>(null);
  const [loadingBackup, setLoadingBackup] = useState<string | null>(null);

  const dirty = text !== null && text !== baseText;

  // Adopt Dokploy's copy when it first loads, and on later changes only while there
  // are no unsaved edits. Adjusting state during render is React's recommended way
  // to derive state from changed input.
  const [seenHash, setSeenHash] = useState<string | null>(null);
  if (file && file.hash !== seenHash) {
    setSeenHash(file.hash);
    if (text === null || !dirty) {
      setText(file.text);
      setBaseText(file.text);
      setBaseHash(file.hash);
    }
  }

  const changedRemotely = Boolean(file && baseHash && file.hash !== baseHash);
  const validation = useMemo(() => (text === null ? null : validateCompose(text)), [text]);

  const discard = () => {
    if (!file) return;
    setText(file.text);
    setBaseText(file.text);
    setBaseHash(file.hash);
  };

  const save = async () => {
    if (text === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await api<{ hash: string; backup: string | null; changed: boolean }>("/api/stack/compose", {
        method: "PUT",
        body: { text, expectedHash: baseHash ?? undefined },
      });
      const saved = text.replace(/\r\n/g, "\n");
      setText(saved);
      setBaseText(saved);
      setBaseHash(result.hash);
      setReviewing(false);
      setNeedsRedeploy(result.changed);
      toast(result.backup ? `Saved. Previous version kept as ${result.backup}` : "Saved");
      reload();
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const openBackup = async (name: string) => {
    setLoadingBackup(name);
    try {
      const backup = await api<{ name: string; text: string }>(`/api/stack/compose/backups/${encodeURIComponent(name)}`);
      setBackupDiff(backup);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), "error");
    } finally {
      setLoadingBackup(null);
    }
  };

  return (
    <div className="space-y-4">
      {error && <Notice tone="danger" title="Could not read the compose file from Dokploy">{error}</Notice>}
      {file && file.sourceType !== "raw" && (
        <Notice tone="warn" title={`This compose is sourced from ${file.sourceType || "a Git provider"}`}>
          Dokploy fetches the compose file from that source on every deploy, so an edit saved here is overwritten. Change the file in its
          repository instead.
        </Notice>
      )}
      {changedRemotely && (
        <Notice
          tone="warn"
          title="The compose file changed in Dokploy"
          action={<Button size="sm" onClick={discard}><RotateCw className="size-3.5" aria-hidden /> Load the new version</Button>}
        >
          It was edited somewhere else after you opened it. Saving is blocked until you load the new version; your unsaved edits will be lost.
        </Notice>
      )}
      {needsRedeploy && (
        <Notice
          tone="accent"
          title="Saved, not yet live"
          action={<RedeployButton reason="apply compose file changes" variant="primary" onQueued={() => setNeedsRedeploy(false)} />}
        >
          Dokploy uses the new compose file on the next deploy. Until then the running containers are unchanged.
        </Notice>
      )}

      {loading && text === null && <Spinner />}
      {text !== null && (
        <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Card
            title="docker-compose.yml"
            description="The compose file Dokploy stores for this stack. A mistake here can stop LibreChat or remove this panel on the next deploy."
            actions={
              <>
                {dirty && <Button onClick={discard}>Discard edits</Button>}
                <Button
                  variant="primary"
                  disabled={!dirty || !validation?.ok}
                  onClick={() => {
                    setSaveError(null);
                    setReviewing(true);
                  }}
                >
                  Review &amp; save
                </Button>
              </>
            }
            flush
          >
            <YamlEditor value={text} onChange={setText} label="docker-compose.yml" />
          </Card>

          <div className="space-y-4">
            <Card title="Validation" description="Checked as you type, and again on the server before saving.">
              {validation && <IssueList issues={validation.issues} />}
              {validation && validation.services.length > 0 && (
                <p className="mt-4 text-xs text-muted">
                  Services: <span className="font-mono">{validation.services.join(", ")}</span>
                </p>
              )}
            </Card>
          </div>
        </div>
      )}

      {file && (
        <Card
          title={`Backups (${file.backups.length})`}
          description="The previous compose file is copied here before every save. The newest 50 are kept."
          flush
        >
          <Table head={<><Th>Saved over on</Th><Th>File</Th><Th align="right">Size</Th><Th align="right" /></>}>
            {file.backups.map((b) => (
              <tr key={b.name}>
                <Td className="whitespace-nowrap">{formatDate(b.createdAt, true)}</Td>
                <Td className="font-mono text-xs break-all">{b.name}</Td>
                <Td align="right">{b.size.toLocaleString()} B</Td>
                <Td align="right">
                  <Button size="sm" onClick={() => openBackup(b.name)} loading={loadingBackup === b.name}>
                    Compare
                  </Button>
                </Td>
              </tr>
            ))}
            {!file.backups.length && (
              <tr><Td className="text-muted">No backups yet. One is written the first time you save a change.</Td><Td /><Td /><Td /></tr>
            )}
          </Table>
        </Card>
      )}

      <Modal
        open={reviewing}
        onClose={() => !saving && setReviewing(false)}
        title="Review changes to the compose file"
        size="xl"
        footer={
          <>
            <Button onClick={() => setReviewing(false)} disabled={saving}>Keep editing</Button>
            <Button variant="primary" onClick={save} loading={saving} disabled={changedRemotely}>Save to Dokploy</Button>
          </>
        }
      >
        <div className="space-y-3">
          <DiffView before={baseText} after={text ?? ""} />
          {validation && validation.issues.length > 0 && <IssueList issues={validation.issues} />}
          <p className="text-xs text-muted">
            The current compose file is copied to the backups folder first. Nothing running changes until the next deploy.
          </p>
          {saveError && <p role="alert" className="rounded-md border border-danger/50 px-3 py-2 text-sm text-danger">{saveError}</p>}
        </div>
      </Modal>

      <Modal
        open={backupDiff !== null}
        onClose={() => setBackupDiff(null)}
        title={`Backup ${backupDiff?.name ?? ""}`}
        size="xl"
        footer={
          <>
            <Button onClick={() => setBackupDiff(null)}>Close</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (!backupDiff) return;
                setText(backupDiff.text);
                setBackupDiff(null);
                toast("Backup loaded into the editor. Review and save to restore it.", "info");
              }}
            >
              Load into editor
            </Button>
          </>
        }
      >
        <p className="mb-3 text-xs text-muted">What restoring this backup would change in the editor&apos;s current content:</p>
        {backupDiff && <DiffView before={text ?? ""} after={backupDiff.text} />}
      </Modal>
    </div>
  );
}
