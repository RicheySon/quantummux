"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, RefreshCw } from "lucide-react";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="main">
      <div className="container">
        <section className="state-panel state-error fade-up" role="alert">
          <span className="ico-tile ico-blush" aria-hidden="true">
            <AlertTriangle />
          </span>
          <span className="eyebrow">Something went wrong</span>
          <h1>We could not load this screen.</h1>
          <p>
            The workspace hit an unexpected error while reading Testnet state. Try again, or go back
            to the overview.
          </p>
          {error.digest ? (
            <span className="tag">
              <span className="mono">ref {error.digest}</span>
            </span>
          ) : null}
          <div className="state-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={reset}>
              <RefreshCw aria-hidden="true" />
              Try again
            </button>
            <Link href="/" className="btn btn-outline btn-lg">
              Back to overview
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
