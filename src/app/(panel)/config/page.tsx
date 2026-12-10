"use client";

import { Boxes, History, Pencil, Plus, RotateCw, Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { ConfigSaveDialog, IssueList, RestartNotice, useNeedsRestart, type ConfigFile } from "@/components/config-save";
import { DiffView } from "@/components/diff-view";
import { EndpointDialog } from "@/components/endpoint-form";
import { RestartServiceButton } from "@/components/restart";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, EmptyState, IconButton, List, Modal, Notice, PageHeader, Row, Segmented, Spinner, Table, Td, Th } from "@/components/ui";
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
              Review and save
            </Button>
            <RestartServiceButton service="librechat" label="Restart LibreChat" onDone={() => setNeedsRestart(false)} />
          </>
        }
      />

      <div className="space-y-6">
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
            action={<Button size="sm" onClick={discard}><RotateCw aria-hidden /> Load the new version</Button>}
          >
            Someone or something else edited librechat.yaml after you opened it. Saving is blocked until you load the new version; your unsaved edits will be lost.
          </Notice>
        )}
        <RestartNotice />

        {loading && text === null && <Spinner />}
        {text !== null && (
          <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <Segmented items={tabs} value={tab} onChange={setTab} label="Config views" idPrefix="config-tab" controls="config-panel" />
                {dirty && <Badge tone="warn">Unsaved edits</Badge>}
              </div>

              <div id="config-panel" role="tabpanel" aria-labelledby={`config-tab-${tab}`}>
                {tab === "editor" && (
                  <Card flush>
                    <YamlEditor value={text} onChange={setText} />
                  </Card>
                )}

                {tab === "endpoints" && (
                  <Card flush>
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3">
                      <p className="max-w-[68ch] min-w-0 flex-1 basis-64 text-[13px] text-muted">
                        A form over <code className="text-xs">endpoints.custom</code>. Changes go into the YAML buffer, with comments and other keys preserved, and are written when you save.
                      </p>
                      <Button size="sm" disabled={Boolean(endpoints.error)} onClick={() => setEndpointDialog({ index: null })}>
                        <Plus aria-hidden /> Add endpoint
                      </Button>
                    </div>
                    {endpoints.error ? (
                      <div className="p-4">
                        <Notice tone="danger" title="Fix the YAML first">{endpoints.error}</Notice>
                      </div>
                    ) : endpoints.list.length ? (
                      <Table head={<><Th>Name</Th><Th>Base URL</Th><Th>API key</Th><Th>Models</Th><Th align="right"><span className="sr-only">Actions</span></Th></>}>
                        {endpoints.list.map((e, i) => {
                          const env = envVarName(e.apiKey);
                          return (
                            <tr key={`${e.name}-${i}`}>
                              <Td className="font-medium whitespace-nowrap">{e.name || "(unnamed)"}</Td>
                              <Td className="max-w-56 truncate font-mono text-xs text-muted">{e.baseURL}</Td>
                              <Td>
                                {env ? (
                                  <code className="text-xs">{env}</code>
                                ) : e.apiKey === "user_provided" ? (
                                  <Badge>user provided</Badge>
                                ) : (
                                  <Badge tone="warn">literal key in file</Badge>
                                )}
                              </Td>
                              <Td className="tabular text-[13px] whitespace-nowrap text-muted">
                                {e.models.length} listed{e.fetch ? " · fetch" : ""}
                                {Object.keys(e.tokenConfig).length ? ` · ${Object.keys(e.tokenConfig).length} priced` : ""}
                              </Td>
                              <Td align="right" className="py-1.5">
                                <div className="flex justify-end">
                                  <IconButton label={`Edit ${e.name}`} onClick={() => setEndpointDialog({ index: i })}>
                                    <Pencil />
                                  </IconButton>
                                  <IconButton label={`Remove ${e.name}`} onClick={() => dropEndpoint(i)}>
                                    <Trash2 />
                                  </IconButton>
                                </div>
                              </Td>
                            </tr>
                          );
                        })}
                      </Table>
                    ) : (
                      <EmptyState icon={Boxes} title="No custom endpoints defined">
                        Add one for each OpenAI-compatible provider. It is written to <code className="text-xs">endpoints.custom</code> in the editor.
                      </EmptyState>
                    )}
                  </Card>
                )}

                {tab === "backups" &&
                  (file?.backups.length ? (
                    <List>
                      {file.backups.map((b) => (
                        <Row key={b.name} label={formatDate(b.createdAt, true)} hint={<span className="font-mono break-all">{b.name}</span>}>
                          <span className="tabular text-[13px] text-muted">{(b.size / 1024).toFixed(1)} KB</span>
                          <Button size="sm" onClick={() => openBackup(b.name)} aria-label={`Compare backup ${b.name}`}>
                            Compare
                          </Button>
                        </Row>
                      ))}
                    </List>
                  ) : (
                    <div className="rounded-xl bg-surface">
                      <EmptyState icon={History} title="No backups yet">
                        The previous version is kept here each time you save.
                      </EmptyState>
                    </div>
                  ))}
              </div>
            </div>

            <Card title="Validation" description="Checked as you type, and again on the server before saving.">
              {validation && <IssueList issues={validation.issues} />}
              {file?.modifiedAt && <p className="mt-3 border-t border-border pt-3 text-xs text-muted">On disk since {formatDate(file.modifiedAt, true)}</p>}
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
        <p className="mb-3 text-[13px] text-muted">What restoring this backup would change in the editor&apos;s current content:</p>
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
