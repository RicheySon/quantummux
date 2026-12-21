"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useOctuol } from "./Provider";

export function ResultBanner() {
  const { sandboxResult, sandboxError } = useOctuol();
  if (!sandboxResult && !sandboxError) return null;

  if (sandboxError) {
    return (
      <section className="banner banner-err" role="alert">
        <div className="banner-head">
          <AlertTriangle aria-hidden="true" />
          <span>That check did not complete: {sandboxError}</span>
        </div>
      </section>
    );
  }

  return (
    <section className="banner banner-ok" aria-live="polite">
      <div className="banner-head">
        <CheckCircle2 aria-hidden="true" />
        <span>Confirmed on Stellar Testnet</span>
      </div>
      <pre className="code-block">{JSON.stringify(sandboxResult, null, 2)}</pre>
    </section>
  );
}
