"use client";

import { Route } from "lucide-react";
import Link from "next/link";

import { ArrowRight, ExternalLink, Globe, Terminal } from "lucide-react";
import deployments from "@/lib/deployments.json";
import { useOctuol } from "@/components/octuol/Provider";
import { ResultBanner } from "@/components/octuol/ResultBanner";
import { short } from "@/components/octuol/types";

export default function InflowPage() {
  const { sandboxBusy, runSandbox } = useOctuol();
  const c = deployments.contracts;
  const vtx = deployments.verifiedTransactions;

  const contracts = [
    { name: "PqSmartAccount · ML-DSA-65", id: c.pqSmartAccount },
    { name: "MuxedInvoiceRouter · W…", id: c.muxedInvoiceRouter },
    { name: "OraclePriceGuard · dual SEP-40", id: c.oraclePriceGuard },
    { name: "SecondaryOracle · SEP-40 feed", id: c.secondaryOracle },
  ];

  const txs = [
    { label: "Price guard check", tx: vtx.dualOracleGuardCheck },
    { label: "Create invoice + W… address", tx: vtx.createInvoice },
    { label: "Settle invoice via W… address", tx: vtx.settleMuxedInvoice },
    { label: "Inflow by configured relayer", tx: vtx.cctpDomain27Inflow },
    { label: "ML-DSA-65 proof verification", tx: vtx.mlDsa65VerifyOnChain },
    { label: "ML-DSA-65 treasury release", tx: vtx.mlDsa65TreasuryRelease },
  ];

  const reference = [
    { label: "TokenMessengerMinter · D27", addr: c.cctpTokenMessengerMinter },
    { label: "MessageTransmitter · D27", addr: c.cctpMessageTransmitter },
    { label: "CctpForwarder · D27", addr: c.cctpForwarder },
  ];

  return (
    <main className="main">
      <div className="container">
        <header className="page-head product-head product-inflow">
          <div className="product-intro">
            <h1>Inflow &amp; contracts</h1>
            <p>Follow the relayer flow and explore the contracts and transactions behind it.</p>
            <div className="product-actions">
              <a href="#inflow-details" className="btn btn-primary">View relayer flow</a>
            </div>
          </div>
          <div className="product-emblem" aria-hidden="true">
            <Route strokeWidth={1.4} />
          </div>
        </header>

        <ResultBanner />

        <div className="grid grid-12" style={{ marginTop: 20 }}>
          <section id="inflow-details" className="card span-7 stack fade-up">
            <div>
              <h2 className="card-title">CCTP-style inflow</h2>
              <p className="card-copy-sm" style={{ marginTop: 8 }}>
                On Stellar (Domain 27), Circle&rsquo;s{" "}
                <span className="mono">CctpForwarder</span> delivers minted USDC to a recipient named
                in hook data. Until that path is wired in,{" "}
                <span className="mono">record_cctp_inflow</span> lets one configured relayer address
                mark a W… invoice paid and move its own tokens to the treasury, with{" "}
                <span className="mono">(source_domain, cctp_nonce)</span> replay protection.
              </p>
            </div>

            <div className="flow">
              <span className="tag">Base Sepolia · Domain 6</span>
              <span className="arrow">
                <ArrowRight />
              </span>
              <span className="tag tag-lav">Circle Iris attestation · next milestone</span>
              <span className="arrow">
                <ArrowRight />
              </span>
              <span className="tag">CctpForwarder · D27</span>
              <span className="arrow">
                <ArrowRight />
              </span>
              <span className="tag tag-blue">Treasury account</span>
            </div>

            <div className="note">
              <strong>Deployment scope.</strong> The Sepolia burn, Iris attestation and Circle
              forwarder delivery are not wired in on this deployment yet. The configured relayer is
              the operator relayer account, and the contract records the attestation hash in an
              event rather than verifying it. The button below confirms on Testnet that any other
              caller is rejected.
            </div>

            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={sandboxBusy !== null}
              onClick={() => runSandbox("cctp_inflow")}
            >
              <Globe aria-hidden="true" />
              {sandboxBusy === "cctp_inflow"
                ? "Checking relayer restriction…"
                : "Verify relayer restriction on Testnet"}
            </button>
          </section>

          <section className="card-plain span-5 stack fade-up d1">
            <div>
              <h2 className="card-title-sm">Circle CCTP testnet contracts</h2>
              <p className="card-copy-sm" style={{ marginTop: 6 }}>
                Recorded for reference; not called by this deployment.
              </p>
            </div>
            <dl className="kv">
              {reference.map((r) => (
                <div key={r.label}>
                  <dt>{r.label}</dt>
                  <dd className="mono">{short(r.addr, 8, 8)}</dd>
                </div>
              ))}
            </dl>
            <dl className="kv">
              <div>
                <dt>Configured relayer</dt>
                <dd className="mono">{short(c.configuredCctpRelayer, 8, 8)}</dd>
              </div>
            </dl>
          </section>

          <section className="card-plain span-12 fade-up d2">
            <div className="row-between" style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span className="ico-tile ico-ice" style={{ width: 34, height: 34 }}>
                  <Terminal />
                </span>
                <h2 className="card-title-sm">Deployment audit trail</h2>
              </div>
            </div>

            <div className="grid grid-12">
              <div className="span-6 stack" style={{ gap: 10 }}>
                <span className="list-label">Protocol 30 contracts</span>
                {contracts.map((item) => (
                  <a
                    key={item.name}
                    className="link-row"
                    href={`https://stellar.expert/explorer/testnet/contract/${item.id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span>{item.name}</span>
                    <span className="end">
                      {short(item.id, 6, 6)}
                      <ExternalLink />
                    </span>
                  </a>
                ))}
              </div>

              <div className="span-6 stack" style={{ gap: 10 }}>
                <span className="list-label">Verified Testnet transactions</span>
                {txs.map((item) => (
                  <a
                    key={item.label}
                    className="link-row"
                    href={item.tx.explorer}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span>{item.label}</span>
                    <span className="end">
                      {short(item.tx.hash, 8, 5)}
                      <ExternalLink />
                    </span>
                  </a>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
