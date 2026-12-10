"use client";

import { Plus, RotateCw, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useApi } from "@/lib/client";
import type { EndpointForm, TokenRates } from "@/lib/config-schema";
import type { Catalog, CatalogModel } from "@/lib/models-catalog";
import { formatCompact, formatUsd } from "@/lib/money";
import { Badge, Button, IconButton, Input, Modal, Notice, SearchInput, Select, Spinner } from "./ui";

const MAX_ROWS = 150;

/** tokenConfig entry for a catalog model, or null when price or context window is unknown. */
function ratesOf(model: CatalogModel): TokenRates | null {
  if (model.promptPerMillion === null || model.completionPerMillion === null || model.context === null) return null;
  return { prompt: model.promptPerMillion, completion: model.completionPerMillion, context: model.context };
}

/**
 * Pick models for one custom endpoint from the list its provider reports,
 * or type an id by hand. The list is fetched by the panel server with the
 * endpoint's key; the browser never sees the key.
 */
export function ModelPicker({
  endpoint,
  onClose,
  onSubmit,
}: {
  endpoint: EndpointForm;
  onClose: () => void;
  onSubmit: (models: string[], rates: Record<string, TokenRates>) => void;
}) {
  const [refresh, setRefresh] = useState(0);
  const path = `/api/models/catalog?endpoint=${encodeURIComponent(endpoint.name)}${refresh ? `&refresh=1&n=${refresh}` : ""}`;
  const { data: catalog, error, loading } = useApi<Catalog & { cached: boolean }>(path);

  const [query, setQuery] = useState("");
  const [type, setType] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [manual, setManual] = useState("");
  const [withPricing, setWithPricing] = useState(true);

  const have = useMemo(() => new Set(endpoint.models), [endpoint.models]);
  const models = useMemo(() => catalog?.models ?? [], [catalog]);
  const byId = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);
  const types = useMemo(() => [...new Set(models.map((m) => m.type).filter((t): t is string => Boolean(t)))].sort(), [models]);
  // Chat models are what an endpoint's list is for; other kinds stay one click away.
  const activeType = type ?? (types.includes("language") ? "language" : "all");

  const filtered = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return models.filter((m) => {
      if (activeType !== "all" && m.type !== activeType) return false;
      const hay = `${m.id} ${m.name ?? ""} ${m.ownedBy ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [models, query, activeType]);

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const addManual = () => {
    const ids = manual.split(/[\s,]+/).map((v) => v.trim()).filter((v) => v && !have.has(v));
    if (ids.length) setSelected((s) => [...s, ...ids.filter((v, i) => !s.includes(v) && ids.indexOf(v) === i)]);
    setManual("");
  };

  const priced = selected.filter((id) => {
    const m = byId.get(id);
    return m && ratesOf(m) && !(id in endpoint.tokenConfig);
  });

  const submit = () => {
    const rates: Record<string, TokenRates> = {};
    if (withPricing) {
      for (const id of priced) {
        const r = ratesOf(byId.get(id) as CatalogModel);
        if (r) rates[id] = r;
      }
    }
    onSubmit(selected, rates);
  };

  /** Checkbox, model, then input price, output price and context window. The context column is dropped on narrow screens. */
  const columns = "grid grid-cols-[auto_minmax(0,1fr)_3.5rem_3.5rem] items-center gap-x-2.5 sm:grid-cols-[auto_minmax(0,1fr)_4.75rem_4.75rem_3.75rem] sm:gap-x-3";

  return (
    <Modal
      open
      onClose={onClose}
      title={`Add models to ${endpoint.name}`}
      size="lg"
      footer={
        <>
          <p className="tabular mr-auto self-center text-[13px] text-muted" aria-live="polite">
            {selected.length ? `${selected.length} selected` : "None selected"}
          </p>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!selected.length} onClick={submit}>
            <Plus aria-hidden /> Add {selected.length || ""} model{selected.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {loading && !catalog && <Spinner label="Asking the provider for its models" />}
        {error && (
          <Notice tone="warn" title="Could not load the provider's model list" action={<Button size="sm" onClick={() => setRefresh((n) => n + 1)}><RotateCw aria-hidden /> Retry</Button>}>
            {error} You can still add models by id below.
          </Notice>
        )}

        {catalog && (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput autoFocus aria-label="Search models" placeholder={`Search ${models.length} models`} value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-48 flex-1" />
              {types.length > 1 && (
                <div className="w-36 shrink-0">
                  <Select aria-label="Kind of model" value={activeType} onChange={(e) => setType(e.target.value)}>
                    <option value="all">All kinds</option>
                    {types.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <IconButton label="Ask the provider again" onClick={() => setRefresh((n) => n + 1)} disabled={loading}>
                <RotateCw className={loading ? "animate-spin" : ""} />
              </IconButton>
            </div>

            <div aria-hidden className={`${columns} mt-3 border-b border-border px-2 pb-1.5 text-xs text-muted`}>
              <span className="w-[13px]" />
              <span>Model</span>
              <span className="text-right">Input</span>
              <span className="text-right">Output</span>
              <span className="text-right max-sm:hidden">Context</span>
            </div>
            <ul className="max-h-[38vh] divide-y divide-border overflow-y-auto" aria-label="Models offered by the provider">
              {filtered.slice(0, MAX_ROWS).map((m) => {
                const added = have.has(m.id);
                const checked = added || selected.includes(m.id);
                const hasPrice = m.promptPerMillion !== null && m.completionPerMillion !== null;
                return (
                  <li key={m.id}>
                    <label className={`${columns} rounded-lg px-2 py-2 text-sm ${added ? "" : "cursor-pointer hover:bg-fill"}`}>
                      <input type="checkbox" checked={checked} disabled={added} onChange={() => toggle(m.id)} />
                      <span className="min-w-0">
                        <span className={`font-medium ${added ? "text-muted" : ""}`}>{m.name ?? m.id}</span> {added && <Badge>already added</Badge>}
                        <span className="block truncate font-mono text-xs text-muted">{m.id}</span>
                      </span>
                      <span className="tabular text-right text-[13px]">
                        {hasPrice && (
                          <>
                            {formatUsd(m.promptPerMillion as number)}
                            <span className="sr-only"> in, </span>
                          </>
                        )}
                      </span>
                      <span className="tabular text-right text-[13px]">
                        {hasPrice && (
                          <>
                            {formatUsd(m.completionPerMillion as number)}
                            <span className="sr-only"> out</span>
                          </>
                        )}
                      </span>
                      <span className="tabular text-right text-[13px] text-muted max-sm:hidden">
                        {m.context !== null && (
                          <>
                            {formatCompact(m.context)}
                            <span className="sr-only"> context</span>
                          </>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
              {!filtered.length && <li className="px-2 py-3 text-[13px] text-muted">No model matches. Add it by id below if you know it exists.</li>}
            </ul>
            <p className="border-t border-border px-2 pt-2 text-xs text-muted">
              {filtered.length > MAX_ROWS ? `Showing the first ${MAX_ROWS} of ${filtered.length}; search to narrow down. ` : ""}
              From {catalog.host}
              {catalog.pricing ? ". Prices are USD per 1M tokens." : ". This provider's list has no prices the panel can convert."}
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="manual-model" className="block text-[13px] font-medium">
            Add by model id
          </label>
          <div className="flex gap-2">
            <Input
              id="manual-model"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addManual();
                }
              }}
              placeholder="moonshotai/kimi-k3"
              spellCheck={false}
              className="font-mono"
            />
            <Button onClick={addManual} disabled={!manual.trim()}>
              Add to selection
            </Button>
          </div>
        </div>

        {selected.length > 0 && (
          <div className="space-y-2.5 border-t border-border pt-3.5">
            <p className="text-[13px] font-medium">Selected ({selected.length})</p>
            <ul className="flex flex-wrap gap-1.5">
              {selected.map((id) => (
                <li key={id} className="inline-flex min-w-0 items-center gap-1 rounded-full bg-fill py-0.5 pr-0.5 pl-2.5 text-xs">
                  <span className="min-w-0 truncate font-mono">{id}</span>
                  <button
                    type="button"
                    onClick={() => toggle(id)}
                    aria-label={`Remove ${id}`}
                    title="Remove"
                    className="pressable grid size-5 shrink-0 place-items-center rounded-full text-muted hover:bg-fill-strong hover:text-danger pointer-coarse:size-7"
                  >
                    <X className="size-3" strokeWidth={2.5} />
                  </button>
                </li>
              ))}
            </ul>
            {priced.length > 0 && (
              <label className="flex items-start gap-2.5 text-sm">
                <input type="checkbox" className="mt-1" checked={withPricing} onChange={(e) => setWithPricing(e.target.checked)} />
                <span>
                  Also save price and context window for {priced.length === selected.length ? "these models" : `${priced.length} of them`}
                  <span className="mt-0.5 block text-xs text-muted">
                    Written to <code>tokenConfig</code> so balances are charged at the provider&apos;s rate. Base rates only: tiered or cached-token prices are not included.
                  </span>
                </span>
              </label>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
