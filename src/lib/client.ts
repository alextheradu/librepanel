"use client";

import { useCallback, useEffect, useState } from "react";

/** Browser-side helpers for calling the panel's own JSON API. */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T = unknown>(
  path: string,
  opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? "GET",
      headers: opts.body === undefined ? undefined : { "content-type": "application/json" },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Cannot reach the panel. It may be restarting.");
  }
  const data = (await res.json().catch(() => null)) as { error?: string; details?: unknown } | null;
  if (res.status === 401 && path !== "/api/auth/login") {
    // A hard navigation on purpose: it drops every piece of client state from the dead session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
    throw new ApiError(401, "Session expired");
  }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.details);
  return data as T;
}

export type Loadable<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
};

/**
 * GET `path` on mount and whenever it changes; `null` skips the request.
 * While a new request is in flight the previous data stays available, so
 * tables can dim instead of collapsing to a spinner.
 */
export function useApi<T>(path: string | null): Loadable<T> {
  const [nonce, setNonce] = useState(0);
  const key = path === null ? null : `${nonce}:${path}`;
  const [settled, setSettled] = useState<{ key: string | null; data: T | null; error: string | null }>({
    key: null,
    data: null,
    error: null,
  });

  useEffect(() => {
    if (path === null || key === null) return;
    let cancelled = false;
    api<T>(path)
      .then((data) => {
        if (!cancelled) setSettled({ key, data, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setSettled((prev) => ({ key, data: prev.data, error: e instanceof Error ? e.message : String(e) }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path, key]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // The assistant changes data from outside the page; refetch when it says so.
  useEffect(() => {
    window.addEventListener(REFRESH_EVENT, reload);
    return () => window.removeEventListener(REFRESH_EVENT, reload);
  }, [reload]);

  const loading = key !== null && settled.key !== key;
  return { data: settled.data, error: loading ? null : settled.error, loading, reload };
}

const REFRESH_EVENT = "librepanel:data-changed";

/** Tells every mounted `useApi` to refetch. */
export function notifyDataChanged() {
  window.dispatchEvent(new Event(REFRESH_EVENT));
}

export function formatDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}
