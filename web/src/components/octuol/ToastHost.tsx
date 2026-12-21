"use client";

import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useOctuol } from "./Provider";

export function ToastHost() {
  const { toasts, dismissToast } = useOctuol();
  if (toasts.length === 0) return null;

  return (
    <div className="toast-host" role="region" aria-live="polite" aria-label="Notifications">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span className="toast-ico">
            {t.kind === "ok" ? (
              <CheckCircle2 aria-hidden="true" />
            ) : t.kind === "error" ? (
              <AlertTriangle aria-hidden="true" />
            ) : (
              <Info aria-hidden="true" />
            )}
          </span>
          <span className="toast-body">
            <strong>{t.title}</strong>
            {t.detail ? <small>{t.detail}</small> : null}
          </span>
          <button
            type="button"
            className="toast-close"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
          >
            <X aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
