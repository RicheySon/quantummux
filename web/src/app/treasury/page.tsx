"use client";

import { Fingerprint } from "lucide-react";
import Link from "next/link";

import { useState } from "react";
import { Cpu, ExternalLink } from "lucide-react";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import deployments from "@/lib/deployments.json";
import { useOctuol } from "@/components/octuol/Provider";
import { ResultBanner } from "@/components/octuol/ResultBanner";
import { formatStroops, short, type PqRun } from "@/components/octuol/types";

export default function TreasuryPage() {
  const { status } = useOctuol();
  const c = deployments.contracts;
  const vtx = deployments.verifiedTransactions;
  const pq = status?.pqState;

  const [message, setMessage] = useState("");
  const [run, setRun] = useState<PqRun | null>(null);

  const signInBrowser = () => {
    const t0 = performance.now();
    const seed = new Uint8Array(32);
    crypto.getRandomValues(seed);
    const kp = ml_dsa65.keygen(seed);
    const t1 = performance.now();

    const msgBytes = new TextEncoder().encode(message);
    const ctx = new TextEncoder().encode("OCTUOL_UI_V1");
    const sig = ml_dsa65.sign(msgBytes, kp.secretKey, { context: ctx });
    const t2 = performance.now();

    const valid = ml_dsa65.verify(sig, msgBytes, kp.publicKey, { context: ctx });
    const t3 = performance.now();

    const tampered = new Uint8Array(sig);
    tampered[64] ^= 0xff;
    const tamperRejected = !ml_dsa65.verify(tampered, msgBytes, kp.publicKey, { context: ctx });

    const toHex = (u: Uint8Array) =>
      Array.from(u.slice(0, 40))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");

    setRun({
      publicKeyHex: toHex(kp.publicKey),
      pkLen: kp.publicKey.length,
      sigHex: toHex(sig),
      sigLen: sig.length,
      message,
      keygenMs: Math.round((t1 - t0) * 10) / 10,
      signMs: Math.round((t2 - t1) * 10) / 10,
      verifyMs: Math.round((t3 - t2) * 10) / 10,
      valid,
      tamperRejected,
    });
  };

  return (
    <main className="main">
      <div className="container">
        <header className="page-head product-head product-treasury">
          <div className="product-intro">
            <h1>Treasury</h1>
            <p>See the treasury account, review recorded releases, and try signature verification in your browser.</p>
            <div className="product-actions">
              <a href="#treasury-account" className="btn btn-primary">View account</a>
            </div>
          </div>
          <div className="product-emblem" aria-hidden="true">
            <Fingerprint strokeWidth={1.4} />
          </div>
        </header>

        <ResultBanner />

        <div className="grid grid-12" style={{ marginTop: 20 }}>
          <section id="treasury-account" className="card span-5 stack fade-up">
            <div>
              <h2 className="card-title">Account state</h2>
              <p className="card-copy-sm" style={{ marginTop: 8 }}>
                Verified with <span className="mono">ml_dsa_65_verify</span> (NIST FIPS 204,
                Category 3). Deployment and <span className="mono">init</span> run once from an
                ordinary Stellar account.
              </p>
            </div>

            <dl className="kv">
              <div>
                <dt>Contract</dt>
                <dd className="mono iris">{short(c.pqSmartAccount, 8, 8)}</dd>
              </div>
              <div>
                <dt>Scheme</dt>
                <dd>ML-DSA-65 · 1952B key · 3309B sig</dd>
              </div>
              <div>
                <dt>Key hash</dt>
                <dd className="mono">
                  {pq ? (
                    short(pq.pqKeyHashHex, 10, 10)
                  ) : (
                    <span className="sk-line" style={{ width: 96 }} aria-label="Loading" />
                  )}
                </dd>
              </div>
              <div>
                <dt>Anti-replay nonce</dt>
                <dd className="mono">
                  {pq ? (
                    pq.nonce
                  ) : (
                    <span className="sk-line" style={{ width: 28 }} aria-label="Loading" />
                  )}
                </dd>
              </div>
              <div>
                <dt>Verified proofs</dt>
                <dd className="mono">
                  {pq ? (
                    pq.verificationCount
                  ) : (
                    <span className="sk-line" style={{ width: 28 }} aria-label="Loading" />
                  )}
                </dd>
              </div>
              <div>
                <dt>Total released</dt>
                <dd>
                  {pq ? (
                    `${formatStroops(pq.totalReleased)} XLM`
                  ) : (
                    <span className="sk-line" style={{ width: 78 }} aria-label="Loading" />
                  )}
                </dd>
              </div>
            </dl>

            <div className="stack" style={{ gap: 10 }}>
              <a
                className="link-row iris"
                href={vtx.mlDsa65VerifyOnChain.explorer}
                target="_blank"
                rel="noreferrer"
              >
                <span>On-chain proof verification</span>
                <span className="end">
                  {short(vtx.mlDsa65VerifyOnChain.hash, 6, 5)}
                  <ExternalLink />
                </span>
              </a>
              <a
                className="link-row iris"
                href={vtx.mlDsa65TreasuryRelease.explorer}
                target="_blank"
                rel="noreferrer"
              >
                <span>Treasury release transaction</span>
                <span className="end">
                  {short(vtx.mlDsa65TreasuryRelease.hash, 6, 5)}
                  <ExternalLink />
                </span>
              </a>
            </div>
          </section>

          <section className="card-plain span-7 stack fade-up d1">
            <div>
              <h2 className="card-title-sm">Sign in your browser</h2>
              <p className="card-copy-sm" style={{ marginTop: 8 }}>
                Generate a fresh ML-DSA-65 keypair, sign the message below, verify it, then flip one
                bit to confirm the signature is rejected.
              </p>
            </div>

            <div className="form-row">
              <input
                className="input mono"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                aria-label="Message to sign"
                placeholder="Type a message to sign"
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={signInBrowser}
                disabled={!message.trim()}
              >
                <Cpu aria-hidden="true" />
                Keygen &amp; sign
              </button>
            </div>

            {run && (
              <div className="stack fade-up">
                <div className="tiles">
                  <div className="tile">
                    <span>Keygen</span>
                    <strong>
                      {run.keygenMs} <em>ms</em>
                    </strong>
                  </div>
                  <div className="tile">
                    <span>Sign</span>
                    <strong>
                      {run.signMs} <em>ms</em>
                    </strong>
                  </div>
                  <div className="tile">
                    <span>Verify</span>
                    <strong>
                      {run.verifyMs} <em>ms</em>
                    </strong>
                  </div>
                </div>

                <dl className="kv">
                  <div>
                    <dt>Public key · {run.pkLen} bytes</dt>
                    <dd className="mono">{run.publicKeyHex}…</dd>
                  </div>
                  <div>
                    <dt>Signature · {run.sigLen} bytes</dt>
                    <dd className="mono">{run.sigHex}…</dd>
                  </div>
                </dl>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                  <span className={run.valid ? "tag tag-blue" : "tag"}>
                    Valid signature · {run.valid ? "verified" : "failed"}
                  </span>
                  <span className={run.tamperRejected ? "tag tag-blue" : "tag"}>
                    1-bit tampered signature · {run.tamperRejected ? "rejected" : "error"}
                  </span>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
