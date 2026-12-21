import Link from "next/link";
import { ArrowRight } from "lucide-react";

export default function NotFound() {
  return (
    <main className="main">
      <div className="container">
        <section className="state-panel fade-up">
          <span className="eyebrow">404</span>
          <h1>This page has no invoice.</h1>
          <p>
            The address you followed is not part of this deployment. Head back to the overview or
            create an invoice instead.
          </p>
          <div className="state-actions">
            <Link href="/" className="btn btn-primary btn-lg">
              Back to overview
              <ArrowRight aria-hidden="true" />
            </Link>
            <Link href="/invoices" className="btn btn-outline btn-lg">
              Open invoices
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
