"use client";

import { Check, CircleAlert, Info, Loader2, Search, TriangleAlert, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/**
 * The shared primitives. Every screen is built from these, so the same control
 * looks and behaves the same everywhere. Styling comes from the role tokens in
 * globals.css; see that file for the reasoning behind the palette.
 */

type ButtonVariant = "primary" | "secondary" | "danger" | "destructive" | "ghost" | "plain";

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary: "bg-accent-fill text-accent-fg hover:brightness-110",
  secondary: "bg-fill text-text hover:bg-fill-strong",
  danger: "bg-danger-fill text-white hover:brightness-110",
  /** Opens something destructive: quiet until the confirm step, where `danger` takes over. */
  destructive: "bg-fill text-danger hover:bg-fill-strong",
  ghost: "text-text hover:bg-fill",
  /** Text in the accent color, for the quiet action next to a louder one. */
  plain: "text-accent hover:bg-fill",
};

const buttonClass = (variant: ButtonVariant, size: "sm" | "md", className: string) =>
  `pressable inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 [&>svg]:size-3.5 ${
    size === "sm" ? "h-7 px-3 text-xs pointer-coarse:h-9" : "h-8 px-3.5 text-[13px] pointer-coarse:h-10"
  } ${BUTTON_STYLES[variant]} ${className}`;

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  className = "",
  children,
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || loading}
      className={buttonClass(variant, size, className)}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** A link that looks like a button, for actions that are really navigation. */
export function ButtonLink({
  href,
  variant = "secondary",
  size = "md",
  className = "",
  children,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  );
}

/** A round, icon-only button. `label` is what assistive technology and the tooltip say. */
export function IconButton({
  label,
  tone = "neutral",
  className = "",
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  label: string;
  tone?: "neutral" | "danger" | "accent";
}) {
  const color = tone === "danger" ? "text-danger" : tone === "accent" ? "text-accent" : "text-muted hover:text-text";
  return (
    <button
      type="button"
      title={label}
      {...props}
      aria-label={label}
      className={`pressable inline-grid size-8 shrink-0 place-items-center rounded-full hover:bg-fill disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent pointer-coarse:size-10 [&>svg]:size-4 ${color} ${className}`}
    >
      {children}
    </button>
  );
}

/* Text is 16px on small screens so iOS does not zoom the page when a field gets focus. */
const INPUT_CLASS =
  "h-8 w-full rounded-lg bg-fill px-2.5 text-sm text-text transition-colors placeholder:text-muted hover:bg-fill-strong focus:bg-fill disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-fill max-md:text-base pointer-coarse:h-10";

export function Input({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${INPUT_CLASS} ${className}`} />;
}

/** A text field with a magnifier, for filtering the list below it. */
export function SearchInput({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={`relative ${className}`}>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted" />
      <input type="search" {...props} className={`${INPUT_CLASS} pl-8 [&::-webkit-search-cancel-button]:appearance-none`} />
    </div>
  );
}

export function Select({ className = "", ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${INPUT_CLASS} select-chevron pr-7 ${className}`} />;
}

export function Textarea({ className = "", ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${INPUT_CLASS} h-auto min-h-20 py-2 leading-snug ${className}`} />;
}

/** A labelled control with the label above it. Inside a list of settings, use `Row` instead. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string | null;
  children: (id: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-medium">
        {label}
      </label>
      {children(id)}
      {error ? <p className="text-xs text-danger">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

/**
 * A section: its title sits above a grouped surface, the way System Settings
 * lays out a pane. `flush` drops the padding for tables and lists of rows.
 */
export function Card({
  title,
  description,
  actions,
  children,
  className = "",
  flush = false,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={`min-w-0 ${className}`}>
      {(title || actions) && (
        <header className="mb-2.5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 px-1">
          <div className="min-w-0">
            {title && <h2 className="text-[15px] leading-snug font-semibold tracking-[-0.01em]">{title}</h2>}
            {description && <p className="mt-0.5 max-w-[68ch] text-[13px] text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={`group-surface rounded-xl bg-surface ${flush ? "overflow-hidden" : "p-4"}`}>{children}</div>
    </section>
  );
}

/** A grouped surface whose children are rows divided by inset hairlines. */
export function List({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`group-surface inset-rows overflow-hidden rounded-xl bg-surface ${className}`}>{children}</div>;
}

/** One setting in a `List`: what it is on the left, its control on the right. */
export function Row({
  label,
  hint,
  htmlFor,
  children,
  className = "",
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  htmlFor?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 ${className}`}>
      <div className="min-w-0 flex-1 basis-56">
        <label htmlFor={htmlFor} className="block text-sm">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      {children && <div className="flex min-w-0 shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  id,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  id?: string;
  /** Needed when no visible <label htmlFor> points at the switch. */
  label?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 before:absolute before:-inset-2.5 before:content-[''] disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-(--switch-on)" : "bg-fill-strong"
      }`}
    >
      <span
        aria-hidden
        className={`absolute top-0.5 left-0.5 size-[18px] rounded-full bg-white shadow-thumb transition-transform duration-200 ease-out ${
          checked ? "translate-x-4" : ""
        }`}
      />
    </button>
  );
}

/**
 * A segmented control: a few views of the same thing, one visible at a time.
 * The thumb slides to the chosen segment. Arrow keys move between segments.
 */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  label,
  idPrefix,
  controls,
}: {
  items: ReadonlyArray<{ id: T; label: React.ReactNode }>;
  value: T;
  onChange: (next: T) => void;
  label: string;
  /** When set, each tab gets the id `${idPrefix}-${id}` so a tabpanel can point at it. */
  idPrefix?: string;
  /** The id of the tabpanel these tabs control. */
  controls?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);

  // The thumb is positioned by hand so that moving it never re-renders the tabs.
  useLayoutEffect(() => {
    const list = listRef.current;
    const thumb = thumbRef.current;
    if (!list || !thumb) return;
    const place = () => {
      const active = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!active) {
        thumb.style.opacity = "0";
        return;
      }
      thumb.style.opacity = "1";
      thumb.style.width = `${active.offsetWidth}px`;
      thumb.style.transform = `translateX(${active.offsetLeft}px)`;
    };
    place();
    // No slide on first paint: the thumb should simply be there.
    const frame = requestAnimationFrame(() => thumb.setAttribute("data-ready", ""));
    const observer = new ResizeObserver(place);
    observer.observe(list);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [value, items]);

  const move = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const index = items.findIndex((i) => i.id === value);
    const next = items[(index + step + items.length) % items.length];
    onChange(next.id);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };

  return (
    <div className="max-w-full overflow-x-auto [scrollbar-width:none]">
      <div ref={listRef} role="tablist" aria-label={label} onKeyDown={move} className="relative inline-flex rounded-[10px] bg-fill p-0.5">
        <span
          ref={thumbRef}
          aria-hidden
          className="seg-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-lg bg-(--seg-thumb) opacity-0 shadow-thumb data-ready:transition-[transform,width] data-ready:duration-200 data-ready:ease-out"
        />
        {items.map((item) => {
          const selected = item.id === value;
          return (
            <button
              key={item.id}
              id={idPrefix ? `${idPrefix}-${item.id}` : undefined}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={controls}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(item.id)}
              className={`relative z-10 h-7 rounded-lg px-3 text-[13px] font-medium whitespace-nowrap transition-colors pointer-coarse:h-9 ${
                selected ? "text-text" : "text-muted hover:text-text"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type Tone = "neutral" | "ok" | "warn" | "danger" | "accent";

const TONE_STYLES: Record<Tone, string> = {
  neutral: "bg-fill text-muted",
  ok: "bg-ok/12 text-ok",
  warn: "bg-warn/12 text-warn",
  danger: "bg-danger/12 text-danger",
  accent: "bg-accent/12 text-accent",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap ${TONE_STYLES[tone]}`}>
      {children}
    </span>
  );
}

/** A small colored square with a white glyph, as in a System Settings sidebar. */
export function IconTile({
  icon: Icon,
  color,
  size = "sm",
}: {
  icon: LucideIcon;
  /** A CSS color, usually one of the `--tile-*` tokens. */
  color: string;
  size?: "sm" | "md" | "lg";
}) {
  const box = size === "lg" ? "size-11 rounded-xl" : size === "md" ? "size-7 rounded-lg" : "size-[22px] rounded-md";
  const glyph = size === "lg" ? "size-6" : size === "md" ? "size-4" : "size-3.5";
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center text-white ${box}`} style={{ background: color }}>
      <Icon className={glyph} strokeWidth={2.25} />
    </span>
  );
}

const NOTICE_ICONS: Record<Tone, LucideIcon> = {
  neutral: Info,
  accent: Info,
  ok: Check,
  warn: TriangleAlert,
  danger: CircleAlert,
};

/** Something the admin should know. The icon carries the tone; the text stays readable. */
export function Notice({
  tone = "neutral",
  title,
  children,
  action,
}: {
  tone?: Tone;
  title?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const Icon = NOTICE_ICONS[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "note"}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface px-3.5 py-3 text-sm [.group-surface_&]:bg-fill [dialog_&]:bg-fill"
    >
      <span aria-hidden className={`grid size-7 shrink-0 place-items-center self-start rounded-lg ${TONE_STYLES[tone]}`}>
        <Icon className="size-4" strokeWidth={2.25} />
      </span>
      <div className="min-w-0 flex-1 basis-64">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className="text-[13px] text-muted">{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-6 text-[13px] text-muted" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label}…
    </div>
  );
}

/** What a list says when it has nothing to show, and what to do about it. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {Icon && (
        <span aria-hidden className="mb-3 grid size-11 place-items-center rounded-xl bg-fill text-muted">
          <Icon className="size-5" />
        </span>
      )}
      <p className="text-sm font-medium">{title}</p>
      {children && <div className="mt-1 max-w-sm text-[13px] text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/**
 * A few headline figures in one strip, divided by hairlines. Use it instead of
 * a row of separate boxes; `sub` is the short context under a figure.
 */
export function Stats({ items }: { items: Array<{ label: string; value: React.ReactNode; sub?: React.ReactNode }> }) {
  return (
    <dl className="group-surface grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {items.map((item) => (
        <div key={item.label} className="bg-surface px-4 py-3.5 max-lg:last:odd:col-span-2">
          <dt className="text-xs text-muted">{item.label}</dt>
          <dd className="tabular mt-1 font-rounded text-[26px] leading-none font-semibold tracking-[-0.02em]">{item.value}</dd>
          {item.sub && <dd className="mt-1.5 text-xs text-muted">{item.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[28px] leading-[1.15] font-bold tracking-[-0.022em]">{title}</h1>
        {description && <p className="mt-1.5 max-w-[62ch] text-[15px] leading-snug text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** How long a closing sheet keeps its content, a little longer than its exit transition. */
const SHEET_EXIT_MS = 170;

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "md" | "lg" | "xl";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // The content stays mounted while the sheet fades out, then goes so forms reset.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  // The native <dialog> provides the focus trap, Escape handling and inert background.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Start in the first field when there is one and a keyboard is likely; otherwise on the
      // sheet itself, so the close button does not open with a focus ring around it.
      const field = window.matchMedia("(pointer: coarse)").matches
        ? null
        : dialog.querySelector<HTMLElement>(
            "[data-sheet-body] :is(input:not([type=hidden], [type=checkbox], [type=radio]), textarea, select):not(:disabled)",
          );
      (field ?? dialog).focus();
    }
    if (!open && dialog.open) dialog.close();
    if (open) return;
    const timer = setTimeout(() => setMounted(false), SHEET_EXIT_MS);
    return () => clearTimeout(timer);
  }, [open]);

  const width = size === "xl" ? "max-w-5xl" : size === "lg" ? "max-w-2xl" : "max-w-md";
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      tabIndex={-1}
      className={`sheet m-auto! w-[calc(100vw-1.5rem)] ${width} rounded-2xl bg-elevated p-0 text-text shadow-pop outline-none`}
    >
      {mounted && (
        <div className="flex max-h-[86dvh] flex-col">
          <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-2">
            <h2 className="pt-0.5 text-[17px] leading-snug font-semibold tracking-[-0.015em]">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="pressable -mr-1 grid size-7 shrink-0 place-items-center rounded-full bg-fill text-muted hover:bg-fill-strong hover:text-text"
            >
              <X className="size-3.5" strokeWidth={2.5} />
            </button>
          </header>
          <div data-sheet-body className="overflow-y-auto px-5 pt-1 pb-4">{children}</div>
          {footer && <footer className="flex flex-wrap justify-end gap-2 px-5 pt-1 pb-4">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/**
 * Confirmation for anything that writes. `onConfirm` may throw: the dialog
 * stays open and shows the error so the admin knows the action did not happen.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  children,
  confirmLabel,
  danger = false,
  disabled = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setError(null);
    onClose();
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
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
      onClose={close}
      title={title}
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={confirm} loading={busy} disabled={disabled}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        {children}
        {error && (
          <p role="alert" className="rounded-lg bg-danger/12 px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export function Th({ children, align = "left" }: { children?: React.ReactNode; align?: "left" | "right" }) {
  return (
    <th scope="col" className={`px-4 py-2 text-xs font-medium whitespace-nowrap text-muted ${align === "right" ? "text-right" : "text-left"}`}>
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "left",
  className = "",
}: {
  children?: React.ReactNode;
  align?: "left" | "right";
  className?: string;
}) {
  return <td className={`px-4 py-2.5 ${align === "right" ? "text-right tabular" : ""} ${className}`}>{children}</td>;
}

export function Table({ head, children }: { head: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-border">
          <tr>{head}</tr>
        </thead>
        <tbody className="divide-y divide-border [&>tr]:transition-colors [&>tr:hover]:bg-fill/40">{children}</tbody>
      </table>
    </div>
  );
}
