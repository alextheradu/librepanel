"use client";

import { Lock, Plus, RotateCw } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { DocumentDialog, InsertDialog } from "@/components/db-document";
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Select, Spinner, Table, Td, Th } from "@/components/ui";
import { useApi } from "@/lib/client";
import { formatNumber } from "@/lib/money";

type CollectionInfo = { name: string; count: number; readOnly: boolean };
type CollectionList = { database: string; collections: CollectionInfo[] };
type DocumentPage = {
  collection: string;
  readOnly: boolean;
  total: number;
  skip: number;
  limit: number;
  rows: { id: string; idType: string; preview: string }[];
};

const PAGE_SIZE = 25;

/** Client-side syntax check so a typo is reported before a request is made. */
function jsonObjectError(text: string): string | null {
  if (!text.trim()) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? null : "Must be a JSON object: { ... }";
  } catch (e) {
    return e instanceof Error ? e.message : "Not valid JSON";
  }
}

function Documents({ info, onCountChanged }: { info: CollectionInfo; onCountChanged: () => void }) {
  const [filterInput, setFilterInput] = useState("");
  const [sortInput, setSortInput] = useState("");
  const [applied, setApplied] = useState({ filter: "", sort: "" });
  const [skip, setSkip] = useState(0);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const [inserting, setInserting] = useState(false);

  const query = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(skip) });
  if (applied.filter) query.set("filter", applied.filter);
  if (applied.sort) query.set("sort", applied.sort);
  const { data, error, loading, reload } = useApi<DocumentPage>(`/api/db/${encodeURIComponent(info.name)}?${query}`);
  const page = data && data.collection === info.name ? data : null;

  const filterError = jsonObjectError(filterInput);
  const sortError = jsonObjectError(sortInput);
  const pending = filterInput.trim() !== applied.filter || sortInput.trim() !== applied.sort;

  const apply = () => {
    if (filterError || sortError) return;
    setApplied({ filter: filterInput.trim(), sort: sortInput.trim() });
    setSkip(0);
  };
  const reset = () => {
    setFilterInput("");
    setSortInput("");
    setApplied({ filter: "", sort: "" });
    setSkip(0);
  };
  const changed = () => {
    reload();
    onCountChanged();
  };

  return (
    <>
      <Card
        flush
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{info.name}</span>
            {info.readOnly && (
              <Badge tone="warn">
                <Lock className="size-3" aria-hidden /> Read-only
              </Badge>
            )}
          </span>
        }
        description={
          page
            ? `${formatNumber(page.total)} document${page.total === 1 ? "" : "s"}${applied.filter ? " match the filter" : ""}`
            : undefined
        }
        actions={
          <>
            <Button onClick={reload} aria-label="Reload documents">
              <RotateCw className="size-4" aria-hidden /> Reload
            </Button>
            {!info.readOnly && (
              <Button variant="primary" onClick={() => setInserting(true)}>
                <Plus className="size-4" aria-hidden /> Insert
              </Button>
            )}
          </>
        }
      >
        <form
          className="grid gap-3 border-b border-border p-4 md:grid-cols-[1fr_16rem_auto] md:items-start"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <Field
            label="Filter (JSON)"
            error={filterError}
            hint={<>Example: <span className="font-mono">{'{"email": "eve@example.com"}'}</span> or <span className="font-mono">{'{"_id": {"$oid": "…"}}'}</span></>}
          >
            {(id) => (
              <Input
                id={id}
                value={filterInput}
                onChange={(e) => setFilterInput(e.target.value)}
                placeholder="{ }"
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                className="font-mono text-xs"
              />
            )}
          </Field>
          <Field label="Sort (JSON)" error={sortError} hint={<>Default: <span className="font-mono">{'{"_id": -1}'}</span> (newest first)</>}>
            {(id) => (
              <Input
                id={id}
                value={sortInput}
                onChange={(e) => setSortInput(e.target.value)}
                placeholder='{"createdAt": -1}'
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                className="font-mono text-xs"
              />
            )}
          </Field>
          <div className="flex gap-2 md:pt-5">
            <Button type="submit" variant={pending ? "primary" : "secondary"} disabled={Boolean(filterError || sortError)}>
              Apply
            </Button>
            <Button onClick={reset} disabled={!filterInput && !sortInput && !applied.filter && !applied.sort}>
              Reset
            </Button>
          </div>
        </form>

        {error && (
          <div className="p-4">
            <Notice tone="danger" title="The query did not run">{error}</Notice>
          </div>
        )}
        {loading && !page && !error && <Spinner />}
        {page && !error && (
          <Table
            head={
              <>
                <Th>_id</Th>
                <Th>Document</Th>
              </>
            }
          >
            {page.rows.map((row) => (
              <tr key={row.id} onClick={() => setOpenDoc(row.id)} className={`cursor-pointer hover:bg-surface-2/60 ${loading ? "opacity-60" : ""}`}>
                <Td className="align-top whitespace-nowrap">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenDoc(row.id);
                    }}
                    className="block max-w-[13rem] truncate font-mono text-xs hover:underline"
                    title={row.id}
                  >
                    {row.id}
                  </button>
                </Td>
                <Td className="w-full max-w-0">
                  <div className="truncate font-mono text-xs text-muted">{row.preview || "(no other fields)"}</div>
                </Td>
              </tr>
            ))}
            {!page.rows.length && (
              <tr>
                <td colSpan={2} className="px-4 py-8 text-center text-sm text-muted">
                  {applied.filter ? "No documents match this filter." : "This collection is empty."}
                </td>
              </tr>
            )}
          </Table>
        )}
        {page && !error && page.total > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted">
            <span>
              {skip + 1}–{Math.min(skip + PAGE_SIZE, page.total)} of {formatNumber(page.total)}
            </span>
            <div className="flex gap-2">
              <Button size="sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>Previous</Button>
              <Button size="sm" disabled={skip + PAGE_SIZE >= page.total} onClick={() => setSkip(skip + PAGE_SIZE)}>Next</Button>
            </div>
          </div>
        )}
      </Card>

      <DocumentDialog
        target={openDoc ? { collection: info.name, id: openDoc } : null}
        onClose={() => setOpenDoc(null)}
        onChanged={changed}
      />
      <InsertDialog
        collection={info.name}
        open={inserting}
        onClose={() => setInserting(false)}
        onInserted={(id) => {
          changed();
          setOpenDoc(id);
        }}
      />
    </>
  );
}

function DatabaseBrowser() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selectedName = params.get("c") ?? "";
  const { data, error, loading, reload } = useApi<CollectionList>("/api/db");
  const [nameFilter, setNameFilter] = useState("");

  const select = (name: string) => router.replace(name ? `${pathname}?c=${encodeURIComponent(name)}` : pathname, { scroll: false });

  const collections = data?.collections ?? [];
  const selected = collections.find((c) => c.name === selectedName) ?? null;
  const visible = collections.filter((c) => c.name.toLowerCase().includes(nameFilter.trim().toLowerCase()));

  return (
    <>
      <PageHeader
        title="Database"
        description={
          data ? (
            <>
              Every collection in the <span className="font-mono">{data.database}</span> MongoDB database, as stored.
            </>
          ) : (
            "Every MongoDB collection, as stored."
          )
        }
      />

      <div className="mb-4">
        <Notice tone="warn" title="Edits here bypass LibreChat">
          Changes go straight to MongoDB with none of LibreChat’s checks or clean-up, and a wrong edit can break it. Prefer the
          Users, Chats and Settings pages where they cover what you need. Credentials show as{" "}
          <span className="font-mono">[hidden]</span> and cannot be changed here; <span className="font-mono">configs</span> is read-only.
        </Notice>
      </div>

      {error && <Notice tone="danger" title="Could not list collections">{error}</Notice>}
      {loading && !data && <Spinner />}

      {data && (
        <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
          {/* Small screens: a select. Large screens: a list beside the documents. */}
          <div className="lg:hidden">
            <Field label="Collection">
              {(id) => (
                <Select id={id} value={selected?.name ?? ""} onChange={(e) => select(e.target.value)}>
                  <option value="">Choose a collection…</option>
                  {collections.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({formatNumber(c.count)}){c.readOnly ? " · read-only" : ""}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>

          <Card flush className="hidden lg:block" title={`${collections.length} collections`}>
            <div className="border-b border-border p-2">
              <Input
                type="search"
                placeholder="Find collection"
                aria-label="Find collection"
                value={nameFilter}
                onChange={(e) => setNameFilter(e.target.value)}
              />
            </div>
            <nav aria-label="Collections" className="max-h-[65vh] overflow-y-auto p-1.5">
              {visible.map((c) => {
                const active = c.name === selected?.name;
                return (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => select(c.name)}
                    aria-current={active ? "true" : undefined}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm ${
                      active ? "bg-surface-2 font-medium" : "text-muted hover:bg-surface-2 hover:text-text"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-mono text-xs">{c.name}</span>
                      {c.readOnly && <Lock className="size-3 shrink-0" aria-label="read-only" />}
                    </span>
                    <span className="tabular shrink-0 text-xs text-muted">{formatNumber(c.count)}</span>
                  </button>
                );
              })}
              {!visible.length && <p className="px-2.5 py-3 text-xs text-muted">No collection matches.</p>}
            </nav>
          </Card>

          <div className="min-w-0">
            {selected ? (
              <Documents key={selected.name} info={selected} onCountChanged={reload} />
            ) : (
              <Card>
                <p className="text-sm text-muted">
                  {selectedName
                    ? `There is no collection named "${selectedName}".`
                    : "Choose a collection to browse its documents."}
                </p>
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export default function DatabasePage() {
  // useSearchParams needs a Suspense boundary so the rest of the shell can prerender.
  return (
    <Suspense fallback={<Spinner />}>
      <DatabaseBrowser />
    </Suspense>
  );
}
