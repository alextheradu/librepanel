"use client";

import { Pencil, Plus, RotateCw, Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { ConfigSaveDialog, IssueList, RestartNotice, useNeedsRestart, type ConfigFile } from "@/components/config-save";
import { DiffView } from "@/components/diff-view";
import { EndpointDialog } from "@/components/endpoint-form";
import { RestartServiceButton } from "@/components/restart";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, Modal, Notice, PageHeader, Spinner, Table, Td, Th } from "@/components/ui";
import { api, formatDate, useApi } from "@/lib/client";
import { envVarName, readEndpoints, removeEndpoint, upsertEndpoint, validateConfig, type EndpointForm } from "@/lib/config-schema";

const YamlEditor = dynamic(() => import("@/components/yaml-editor"), {
  ssr: false,
  loading: () => <Spinner label="Loading editor" />,
});

type Tab = "editor" | "endpoints" | "backups";

export default function ConfigPage() {
  const toast = useToast();
  const { data: file, error, loading, reload } = useApi<ConfigFile>("/api/config");
  const [text, setText] = useState<string | null>(null);
  /** Hash of the on-disk version the editor buffer was loaded from. */
  const [baseHash, setBaseHash] = useState<string | null>(null);
  const [baseText, setBaseText] = useState("");
  const [tab, setTab] = useState<Tab>("editor");
  const [reviewing, setReviewing] = useState(false);
  const [, setNeedsRestart] = useNeedsRestart();
  const [endpointDialog, setEndpointDialog] = useState<{ index: number | null } | null>(null);
  const [backupDiff, setBackupDiff] = useState<{ name: string; text: string } | null>(null);

  const dirty = text !== null && text !== baseText;

  // Adopt the on-disk file when it first loads, and on later changes only while
  // there are no unsaved edits. Adjusting state during render (rather than in an
  // effect) is React's recommended way to derive state from changed input.
  const [seenHash, setSeenHash] = useState<string | null>(null);
  if (file && file.hash !== seenHash) {
    setSeenHash(file.hash);
    if (text === null || !dirty) {
      setText(file.text);
      setBaseText(file.text);
      setBaseHash(file.hash);
    }
  }

  const changedOnDisk = Boolean(file && baseHash && file.hash !== baseHash);
  const validation = useMemo(() => (text === null ? null : validateConfig(text)), [text]);
  const endpoints = useMemo<{ list: EndpointForm[]; error: string | null }>(() => {
    if (text === null) return { list: [], error: null };
    try {
      return { list: readEndpoints(text), error: null };
    } catch (e) {
      return { list: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [text]);

  const discard = () => {
    if (!file) return;
    setText(file.text);
    setBaseText(file.text);
    setBaseHash(file.hash);
  };

  const applyEndpoint = (index: number | null, endpoint: EndpointForm) => {
    if (text === null) return;
    try {
      setText(upsertEndpoint(text, index, endpoint));
      setEndpointDialog(null);
      toast("Applied to the editor. Review and save to write the file.", "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const dropEndpoint = (index: number) => {
    if (text === null) return;
    try {
      setText(removeEndpoint(text, index));
      toast("Removed in the editor. Review and save to write the file.", "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const openBackup = async (name: string) => {
    try {
      setBackupDiff(await api<{ name: string; text: string }>(`/api/config/backups/${encodeURIComponent(name)}`));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "editor", label: "YAML" },
    { id: "endpoints", label: `Custom endpoints${endpoints.error ? "" : ` (${endpoints.list.length})`}` },
    { id: "backups", label: `Backups (${file?.backups.length ?? 0})` },
  ];

  return (
    <>
      <PageHeader
        title="Config file"
        description="librechat.yaml, edited in place. Every save is validated first and the previous version is kept as a backup. LibreChat reads the file only at startup."
        actions={
          <>
            {dirty && <Button onClick={discard}>Discard edits</Button>}
            <Button variant="primary" disabled={!dirty || !validation?.ok} onClick={() => setReviewing(true)}>
              Review &amp; save
            </Button>
            <RestartServiceButton service="librechat" label="Restart LibreChat" onDone={() => setNeedsRestart(false)} />
          </>
        }
      />

      <div className="space-y-4">
        {error && <Notice tone="danger" title="Could not read the config">{error}</Notice>}
        {file && !file.exists && (
          <Notice tone="warn" title="File not found">
            Nothing exists at the mounted path yet. Saving will create it.
          </Notice>
        )}
        {changedOnDisk && (
          <Notice
            tone="warn"
            title="The file changed on disk"
            action={<Button size="sm" onClick={discard}><RotateCw className="size-3.5" aria-hidden /> Load the new version</Button>}
          >
            Someone or something else edited librechat.yaml after you opened it. Saving is blocked until you load the new version; your unsaved edits will be lost.
          </Notice>
        )}
        <RestartNotice />

        {loading && text === null && <Spinner />}
        {text !== null && (
          <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 rounded-lg border border-border bg-surface">
              <div role="tablist" aria-label="Config views" className="flex gap-1 overflow-x-auto border-b border-border px-2 pt-2">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    type="button"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`-mb-px rounded-t-md border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
                      tab === t.id ? "border-accent font-medium" : "border-transparent text-muted hover:text-text"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
                {dirty && <span className="ml-auto self-center pr-2"><Badge tone="warn">Unsaved edits</Badge></span>}
              </div>

              {tab === "editor" && <YamlEditor value={text} onChange={setText} />}

              {tab === "endpoints" && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <p className="text-xs text-muted">
                      A form over <code className="font-mono">endpoints.custom</code>. Changes go into the YAML buffer, with comments and other keys preserved, and are written when you save.
                    </p>
                    <Button size="sm" disabled={Boolean(endpoints.error)} onClick={() => setEndpointDialog({ index: null })}>
                      <Plus className="size-3.5" aria-hidden /> Add endpoint
                    </Button>
                  </div>
                  {endpoints.error ? (
                    <div className="px-4 pb-4">
                      <Notice tone="danger" title="Fix the YAML first">{endpoints.error}</Notice>
                    </div>
                  ) : (
                    <Table head={<><Th>Name</Th><Th>Base URL</Th><Th>API key</Th><Th>Models</Th><Th align="right">Actions</Th></>}>
                      {endpoints.list.map((e, i) => {
                        const env = envVarName(e.apiKey);
                        return (
                          <tr key={`${e.name}-${i}`}>
                            <Td className="font-medium">{e.name || "(unnamed)"}</Td>
                            <Td className="max-w-56 truncate font-mono text-xs">{e.baseURL}</Td>
                            <Td>
                              {env ? (
                                <code className="font-mono text-xs">{env}</code>
                              ) : e.apiKey === "user_provided" ? (
                                <Badge>user provided</Badge>
                              ) : (
                                <Badge tone="warn">literal key in file</Badge>
                              )}
                            </Td>
                            <Td className="text-xs text-muted">
                              {e.models.length} listed{e.fetch ? " · fetch" : ""}
                              {Object.keys(e.tokenConfig).length ? ` · ${Object.keys(e.tokenConfig).length} priced` : ""}
                            </Td>
                            <Td align="right">
                              <div className="flex justify-end">
                                <button type="button" aria-label={`Edit ${e.name}`} title="Edit" onClick={() => setEndpointDialog({ index: i })} className="rounded p-1.5 text-muted hover:bg-surface-2 hover:text-text">
                                  <Pencil className="size-4" />
                                </button>
                                <button type="button" aria-label={`Remove ${e.name}`} title="Remove" onClick={() => dropEndpoint(i)} className="rounded p-1.5 text-muted hover:bg-surface-2 hover:text-danger">
                                  <Trash2 className="size-4" />
                                </button>
                              </div>
                            </Td>
                          </tr>
                        );
                      })}
                      {!endpoints.list.length && (
                        <tr><Td className="text-muted">No custom endpoints defined.</Td><Td /><Td /><Td /><Td /></tr>
                      )}
                    </Table>
                  )}
                </div>
              )}

              {tab === "backups" && (
                <Table head={<><Th>Saved over at</Th><Th>File</Th><Th align="right">Size</Th><Th align="right">Actions</Th></>}>
                  {(file?.backups ?? []).map((b) => (
                    <tr key={b.name}>
                      <Td className="whitespace-nowrap">{formatDate(b.createdAt, true)}</Td>
                      <Td className="font-mono text-xs text-muted">{b.name}</Td>
                      <Td align="right">{(b.size / 1024).toFixed(1)} KB</Td>
                      <Td align="right">
                        <Button size="sm" onClick={() => openBackup(b.name)}>Compare</Button>
                      </Td>
                    </tr>
                  ))}
                  {!file?.backups.length && (
                    <tr><Td className="text-muted">No backups yet. One is written each time you save.</Td><Td /><Td /><Td /></tr>
                  )}
                </Table>
              )}
            </div>

            <Card title="Validation" description="Checked as you type, and again on the server before saving.">
              {validation && <IssueList issues={validation.issues} />}
              {file?.modifiedAt && <p className="mt-4 text-xs text-muted">On disk since {formatDate(file.modifiedAt, true)}</p>}
            </Card>
          </div>
        )}
      </div>

      <ConfigSaveDialog
        open={reviewing}
        baseText={baseText}
        baseHash={baseHash}
        proposed={text ?? ""}
        onClose={() => setReviewing(false)}
        onReload={() => {
          setReviewing(false);
          discard();
        }}
        onSaved={(result) => {
          setText(result.text);
          setBaseText(result.text);
          setBaseHash(result.hash);
          setReviewing(false);
          toast(result.backup ? `Saved. Previous version kept as ${result.backup}` : "Saved");
          reload();
        }}
      />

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
                setTab("editor");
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

      {endpointDialog && (
        <EndpointDialog
          initial={endpointDialog.index === null ? null : endpoints.list[endpointDialog.index]}
          existingNames={endpoints.list.filter((_, i) => i !== endpointDialog.index).map((e) => e.name)}
          onClose={() => setEndpointDialog(null)}
          onSubmit={(endpoint) => applyEndpoint(endpointDialog.index, endpoint)}
        />
      )}
    </>
  );
}
