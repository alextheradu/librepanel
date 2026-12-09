"use client";

import { Copy, Lock, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { DiffView } from "@/components/diff-view";
import { useToast } from "@/components/toast";
import { Badge, Button, ConfirmDialog, Modal, Notice, Spinner } from "@/components/ui";
import { api, useApi } from "@/lib/client";

/** Mirrors GET /api/db/[collection]/[id] (see src/lib/dbbrowser.ts). */
type DocumentView = {
  collection: string;
  id: string;
  idType: string;
  readOnly: boolean;
  document: unknown;
  hiddenFields: string[];
  etag: string;
};

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/** Parses editor text. Extended JSON is plain JSON, so this only checks syntax and shape. */
export function checkDocumentText(text: string): { value: unknown; error: null } | { value: null; error: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : "Not valid JSON" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { value: null, error: "A document must be a JSON object: { ... }" };
  }
  return { value, error: null };
}

export function JsonTextarea({
  value,
  onChange,
  label,
  rows = 22,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  rows?: number;
}) {
  return (
    <textarea
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      rows={rows}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      className="block w-full resize-y rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs leading-5"
    />
  );
}

function DocumentBody({
  collection,
  id,
  onChanged,
  onClose,
}: {
  collection: string;
  id: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const path = `/api/db/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`;
  const { data, error, loading, reload } = useApi<DocumentView>(path);
  const [draft, setDraft] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (error) return <Notice tone="danger" title="Could not load this document">{error}</Notice>;
  if (!data || (loading && draft === null)) return <Spinner label="Loading document" />;

  const original = pretty(data.document);
  const editing = draft !== null;
  const checked = editing ? checkDocumentText(draft) : null;
  const normalized = checked && !checked.error ? pretty(checked.value) : null;
  const dirty = normalized !== null && normalized !== original;

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await api<DocumentView & { changed: string[] }>(path, { method: "PUT", body: { document: draft, etag: data.etag } });
      toast(result.changed.length ? `Saved: ${result.changed.join(", ")}` : "Nothing changed");
      setDraft(null);
      setReviewing(false);
      reload();
      onChanged();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className="font-mono text-text">{collection}</span>
        <span className="font-mono break-all">{data.id}</span>
        <Badge>{data.idType} id</Badge>
        {data.readOnly && (
          <Badge tone="warn">
            <Lock className="size-3" aria-hidden /> Read-only collection
          </Badge>
        )}
      </div>

      {data.hiddenFields.length > 0 && (
        <Notice>
          {data.hiddenFields.length === 1 ? "The field " : "The fields "}
          <span className="font-mono text-text">{data.hiddenFields.join(", ")}</span>
          {data.hiddenFields.length === 1 ? " holds a credential. It is" : " hold credentials. They are"} shown as{" "}
          <span className="font-mono">[hidden]</span> and {data.hiddenFields.length === 1 ? "keeps its" : "keep their"} stored value when you save.
        </Notice>
      )}

      {!editing && (
        <pre className="max-h-[55vh] overflow-auto rounded-md border border-border bg-surface-2/60 px-3 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap">
          {original}
        </pre>
      )}

      {editing && !reviewing && (
        <>
          <JsonTextarea label="Document as Extended JSON" value={draft} onChange={setDraft} />
          {checked?.error ? (
            <p role="alert" className="text-xs text-danger">Not valid yet: {checked.error}</p>
          ) : (
            <p className="text-xs text-muted">
              Extended JSON: write ids as <span className="font-mono">{'{"$oid": "…"}'}</span> and dates as{" "}
              <span className="font-mono">{'{"$date": "2026-01-31T12:00:00Z"}'}</span>. <span className="font-mono">_id</span> cannot change.
            </p>
          )}
        </>
      )}

      {editing && reviewing && normalized !== null && (
        <>
          <p className="text-sm">Review the change. Only the fields that differ are written.</p>
          <DiffView before={original} after={normalized} />
        </>
      )}

      {saveError && (
        <p role="alert" className="rounded-md border border-danger/50 px-3 py-2 text-sm text-danger">
          {saveError}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
        {!editing && (
          <>
            <Button
              onClick={() => {
                void navigator.clipboard?.writeText(original).then(() => toast("Copied"));
              }}
            >
              <Copy className="size-4" aria-hidden /> Copy
            </Button>
            {!data.readOnly && (
              <>
                <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="size-4" aria-hidden /> Delete
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    setSaveError(null);
                    setDraft(original);
                  }}
                >
                  <Pencil className="size-4" aria-hidden /> Edit
                </Button>
              </>
            )}
            <Button onClick={onClose}>Close</Button>
          </>
        )}
        {editing && !reviewing && (
          <>
            <Button
              onClick={() => {
                setDraft(null);
                setSaveError(null);
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" disabled={!dirty} onClick={() => setReviewing(true)}>
              Review changes
            </Button>
          </>
        )}
        {editing && reviewing && (
          <>
            <Button onClick={() => setReviewing(false)} disabled={saving}>
              Back to editing
            </Button>
            <Button variant="primary" onClick={save} loading={saving}>
              Save to database
            </Button>
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this document?"
        confirmLabel="Delete document"
        danger
        onConfirm={async () => {
          await api(path, { method: "DELETE" });
          toast("Document deleted");
          onChanged();
          onClose();
        }}
      >
        <p>
          The document <span className="font-mono break-all">{data.id}</span> will be removed from{" "}
          <span className="font-mono">{collection}</span> for good.
        </p>
        <p className="text-muted">
          Nothing that refers to it is cleaned up. To remove a user or a conversation with everything attached, use the Users or Chats page.
        </p>
      </ConfirmDialog>
    </div>
  );
}

/** View, edit or delete one document. */
export function DocumentDialog({
  target,
  onClose,
  onChanged,
}: {
  target: { collection: string; id: string } | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Modal open={target !== null} onClose={onClose} title="Document" size="xl">
      {target && (
        <DocumentBody key={`${target.collection}/${target.id}`} collection={target.collection} id={target.id} onChanged={onChanged} onClose={onClose} />
      )}
    </Modal>
  );
}

/** Insert a new document into `collection`. */
export function InsertDialog({
  collection,
  open,
  onClose,
  onInserted,
}: {
  collection: string;
  open: boolean;
  onClose: () => void;
  onInserted: (id: string) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("{\n  \n}");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checked = checkDocumentText(text);
  const empty = !checked.error && Object.keys(checked.value as object).length === 0;

  const insert = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ id: string }>(`/api/db/${encodeURIComponent(collection)}`, { method: "POST", body: { document: text } });
      toast("Document inserted");
      setText("{\n  \n}");
      onInserted(result.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={`Insert into ${collection}`}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={insert} loading={busy} disabled={Boolean(checked.error) || empty}>
            Insert document
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted">
          The document is stored exactly as typed. LibreChat’s own defaults and checks are not applied, and an{" "}
          <span className="font-mono">_id</span> is generated if you leave it out.
        </p>
        <JsonTextarea label="New document as Extended JSON" value={text} onChange={setText} rows={14} />
        {checked.error && text.trim() !== "" && (
          <p role="alert" className="text-xs text-danger">Not valid yet: {checked.error}</p>
        )}
        {error && (
          <p role="alert" className="rounded-md border border-danger/50 px-3 py-2 text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
