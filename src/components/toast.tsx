"use client";

import { Check, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState } from "react";

type ToastKind = "ok" | "error" | "info";
type Toast = { id: number; kind: ToastKind; message: string };

const ToastContext = createContext<(message: string, kind?: ToastKind) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const push = useCallback((message: string, kind: ToastKind = "ok") => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, kind, message }]);
    // Errors stay longer: they usually need reading, not just noticing.
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 8000 : 4000);
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[100] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.kind === "error" ? "alert" : "status"}
            className="toast pointer-events-auto flex max-w-md items-start gap-2.5 rounded-2xl bg-elevated py-2.5 pr-4 pl-3 text-[13px] font-medium shadow-pop"
          >
            <span
              aria-hidden
              className={`mt-px grid size-5 shrink-0 place-items-center rounded-full text-white ${
                t.kind === "error" ? "bg-danger-fill" : t.kind === "ok" ? "bg-(--switch-on)" : "bg-(--tile-gray)"
              }`}
            >
              {t.kind === "error" ? <X className="size-3" strokeWidth={3} /> : t.kind === "ok" ? <Check className="size-3" strokeWidth={3} /> : <Info className="size-3" strokeWidth={3} />}
            </span>
            <span className="min-w-0">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
