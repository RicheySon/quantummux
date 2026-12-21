"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { StatusData } from "./types";

type SandboxAction = "create_and_settle" | "check_oracle" | "cctp_inflow";

export interface Toast {
  id: number;
  kind: "ok" | "error" | "info";
  title: string;
  detail?: string;
}

interface OctuolContextValue {
  status: StatusData | null;
  loading: boolean;
  refresh: (force?: boolean) => Promise<void>;
  sandboxBusy: string | null;
  sandboxResult: Record<string, unknown> | null;
  sandboxError: string | null;
  runSandbox: (action: SandboxAction, payload?: Record<string, unknown>) => Promise<void>;
  clearSandbox: () => void;
  copy: (key: string, value: string, label?: string) => void;
  copiedKey: string | null;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  notify: (kind: Toast["kind"], title: string, detail?: string) => void;
}

const OctuolContext = createContext<OctuolContextValue | null>(null);

export function OctuolProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<StatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [sandboxBusy, setSandboxBusy] = useState<string | null>(null);
  const [sandboxResult, setSandboxResult] = useState<Record<string, unknown> | null>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: number) => {
    setToasts((cur) => cur.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const notify = useCallback(
    (kind: Toast["kind"], title: string, detail?: string) => {
      const id = ++toastId.current;
      setToasts((cur) => [...cur.slice(-2), { id, kind, title, detail }]);
      const timer = setTimeout(() => dismissToast(id), kind === "error" ? 6000 : 3600);
      timers.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((t) => clearTimeout(t));
      map.clear();
    };
  }, []);

  const refresh = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/testnet/status${force ? "?fresh=1" : ""}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.ok) setStatus(data);
    } catch {
      /* status stays on the last good snapshot */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const runSandbox = useCallback(
    async (action: SandboxAction, payload: Record<string, unknown> = {}) => {
      setSandboxBusy(action);
      setSandboxError(null);
      setSandboxResult(null);
      try {
        const body =
          action === "create_and_settle" ? { action, ...payload } : { action, symbol: "XLM" };
        const res = await fetch("/api/testnet/sandbox", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || "Request failed");
        setSandboxResult(data);
        if (action === "create_and_settle") {
          notify("ok", "Invoice created and settled", "The payment is on its way to treasury.");
        } else if (action === "check_oracle") {
          notify("ok", "Price guard passed", "Both feeds agree inside the spread limit.");
        } else {
          notify(
            "ok",
            "Unauthorized caller rejected",
            "Only the configured relayer can record an inflow."
          );
        }
        await refresh(true);
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : "Execution error";
        setSandboxError(message);
        notify("error", "That check did not complete", message);
      } finally {
        setSandboxBusy(null);
      }
    },
    [refresh, notify]
  );

  const clearSandbox = useCallback(() => {
    setSandboxResult(null);
    setSandboxError(null);
  }, []);

  const copy = useCallback(
    (key: string, value: string, label = "Copied to clipboard") => {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(value).catch(() => undefined);
      }
      setCopiedKey(key);
      notify("info", label, value.length > 48 ? `${value.slice(0, 20)}…${value.slice(-8)}` : value);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
    },
    [notify]
  );

  return (
    <OctuolContext.Provider
      value={{
        status,
        loading,
        refresh,
        sandboxBusy,
        sandboxResult,
        sandboxError,
        runSandbox,
        clearSandbox,
        copy,
        copiedKey,
        toasts,
        dismissToast,
        notify,
      }}
    >
      {children}
    </OctuolContext.Provider>
  );
}

export function useOctuol() {
  const ctx = useContext(OctuolContext);
  if (!ctx) throw new Error("useOctuol must be used inside OctuolProvider");
  return ctx;
}
