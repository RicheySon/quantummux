"use client";

import { BrandMark } from "@/components/octuol/Brand";

import Link from "next/link";
import { ArrowRight, Check, Copy, Lock, Activity } from "lucide-react";
import { useOctuol } from "@/components/octuol/Provider";
import { InvoiceStack } from "@/components/octuol/InvoiceStack";
import { formatPrice14, formatStroops } from "@/components/octuol/types";

export default function OverviewPage() {
  const { status } = useOctuol();
  const stats = status?.routerStats;
  const pq = status?.pqState;

  return (
    <main className="main">
      <div className="container">
        <section className="hero fade-up">
          <div>
            <span className="eyebrow">Live on Stellar Testnet</span>
            <h1 className="hero-title">
              Business invoices,
              <br />
              settled on-chain.
            </h1>
            <p className="hero-sub">
              Every invoice gets its own Stellar address. Payment settles into a treasury that
              checks ML-DSA-65 signatures before money moves.
            </p>
            <div className="hero-actions">
              <Link href="/invoices" className="btn btn-primary btn-lg">
                Create an invoice
                <ArrowRight aria-hidden="true" />
              </Link>
              <Link href="/treasury" className="btn btn-outline btn-lg">
                See the treasury
              </Link>
            </div>
            <div className="hero-rates">
              <span className="rate-row">
                <span className="rate-check">
                  <Check />
                </span>
                One contract, <strong>every invoice</strong>
              </span>
              <span className="rate-row">
                <span className="rate-check">
                  <Check />
                </span>
                <strong>ML-DSA-65</strong> on-chain
              </span>
            </div>
          </div>
          <InvoiceStack />
        </section>

        <section className="metric-band fade-up d1" aria-label="Live network metrics">
          <div className="metric-cell">
            <span className="metric-label">Settled invoices</span>
            <div className="metric-value">
              {stats ? stats.settled_invoices : <span className="skeleton" aria-label="Loading" />}
            </div>
            <span className="metric-sub">
              {stats ? `of ${stats.total_invoices} created` : "Reading Testnet…"}
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Invoice volume</span>
            <div className="metric-value">
              {stats ? (
                <>
                  {formatStroops(stats.total_volume)} <em>XLM</em>
                </>
              ) : (
                <span className="skeleton" aria-label="Loading" />
              )}
            </div>
            <span className="metric-sub">Routed to treasury</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Treasury released</span>
            <div className="metric-value">
              {pq ? (
                <>
                  {formatStroops(pq.totalReleased)} <em>XLM</em>
                </>
              ) : (
                <span className="skeleton" aria-label="Loading" />
              )}
            </div>
            <span className="metric-sub">Signed releases</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">XLM / USD</span>
            <div className="metric-value">
              {status ? (
                formatPrice14(status.reflectorPrices?.XLM?.price)
              ) : (
                <span className="skeleton" aria-label="Loading" />
              )}
            </div>
            <span className="metric-sub">Reflector Testnet feed</span>
          </div>
        </section>

        <section id="how" className="pillars fade-up d2" aria-label="How Octuol works">
          <Link href="/invoices" className="pillar">
            <span className="ico-tile ico-ice">
              <Copy />
            </span>
            <h3>One address per invoice</h3>
            <p>
              The invoice number is encoded into a W… address. Pay it, and the router marks the
              invoice paid and forwards the money to treasury.
            </p>
            <span className="go">
              Open invoices <ArrowRight />
            </span>
          </Link>

          <Link href="/treasury" className="pillar">
            <span className="ico-tile ico-lav">
              <Lock />
            </span>
            <h3>Treasury with PQ signatures</h3>
            <p>
              Releases and key rotations need a NIST FIPS 204 ML-DSA-65 signature, verified on-chain
              by the contract before funds move.
            </p>
            <span className="go">
              Open treasury <ArrowRight />
            </span>
          </Link>

          <Link href="/price-guard" className="pillar">
            <span className="ico-tile ico-blush">
              <Activity />
            </span>
            <h3>A price guard on every check</h3>
            <p>
              When enabled, the guard compares two SEP-40 feeds for freshness and spread. The secondary feed is operator-run, and the browser sandbox does not enable this check.
            </p>
            <span className="go">
              Open price guard <ArrowRight />
            </span>
          </Link>
        </section>

        <section className="trust-section" aria-labelledby="trust-title">
          <div className="trust-copy"><span className="eyebrow">Thoughtful by design</span><h2 id="trust-title">A clearer view of where your money goes.</h2><p>From an invoice’s unique address to the treasury’s release checks, explore the pieces behind each testnet transaction.</p><Link href="/treasury" className="btn btn-primary">Explore treasury <ArrowRight aria-hidden="true" /></Link></div>
          <div className="trust-visual" aria-hidden="true"><div className="trust-orbit trust-orbit-one"/><div className="trust-orbit trust-orbit-two"/><div className="trust-core"><BrandMark size={51} /></div><span className="trust-card trust-card-one">INVOICE ADDRESS<strong>One ID, one address</strong></span><span className="trust-card trust-card-two">TREASURY RELEASE<strong>ML-DSA-65 verified</strong></span></div>
          <div className="trust-details"><div><strong>Made for clear records</strong><p>Each invoice is identified by an ID encoded in its muxed address.</p></div><div><strong>Signature-checked releases</strong><p>Treasury release calls verify an ML-DSA-65 signature on-chain.</p></div><div><strong>Built for visibility</strong><p>Follow invoice activity and explore the checks behind each transaction.</p></div></div>
        </section>

        <section id="flow" className="band fade-up d3">
          <div>
            <span className="eyebrow">How settlement flows</span>
            <h2>From purchase order to treasury in three steps.</h2>
            <p className="lede">
              No contract is deployed per invoice. The router keeps every invoice under its own
              64-bit ID and derives the address from it.
            </p>
            <div className="steps" style={{ marginTop: 28 }}>
              <div className="step">
                <span className="step-num">1</span>
                <span>
                  <strong>Create the invoice</strong>
                  <span>Store the amount, client reference and due date under an invoice ID.</span>
                </span>
              </div>
              <div className="step">
                <span className="step-num">2</span>
                <span>
                  <strong>Share its W… address</strong>
                  <span>The payer gets one address that already names the invoice.</span>
                </span>
              </div>
              <div className="step">
                <span className="step-num">3</span>
                <span>
                  <strong>Settle into treasury</strong>
                  <span>
                    Tokens move to the treasury account; releasing them needs a valid ML-DSA-65
                    signature.
                  </span>
                </span>
              </div>
            </div>
          </div>

          <div className="card-elevated" style={{ padding: 28 }}>
            <span className="eyebrow neutral">Deployment scope</span>
            <p className="card-title-sm" style={{ margin: "12px 0 10px" }}>
              Built for real invoices, running on Testnet today.
            </p>
            <p className="card-copy-sm">
              This deployment settles the native XLM test asset and uses an operator relayer account
              for cross-chain inflows. Circle&rsquo;s CCTP forwarder and Iris attestation are the next
              milestone.
            </p>
            <div style={{ display: "flex", gap: 12, marginTop: 20, flexWrap: "wrap" }}>
              <Link href="/inflow" className="btn btn-outline">
                See inflow &amp; contracts
                <ArrowRight aria-hidden="true" />
              </Link>
              <Link href="/invoices" className="btn btn-primary">
                Try an invoice
              </Link>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
