"use client";

import { Check } from "lucide-react";
import { useOctuol } from "./Provider";
import { formatStroops, isPaid, short } from "./types";

function dueLabel(ts?: string) {
  if (!ts || ts === "0") return "—";
  const ms = Number(ts) * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function InvoiceStack() {
  const { status } = useOctuol();
  const latest = status?.invoices?.[0];
  const pq = status?.pqState;
  const guard = status?.oracleConfig;

  if (!status) {
    return (
      <div className="stack-stage" aria-hidden="true">
        <div className="inv-card inv-back">
          <div className="inv-label">Payment terms</div>
          <span className="skeleton row w80" style={{ marginTop: 14 }} />
        </div>
        <div className="inv-card inv-mid">
          <div className="inv-label">Treasury checks</div>
          <span className="skeleton row w80" style={{ marginTop: 14 }} />
          <span className="skeleton row w60" />
        </div>
        <div className="inv-card inv-front">
          <div className="inv-label">Latest invoice</div>
          <span className="skeleton row w80" style={{ marginTop: 18 }} />
          <span className="skeleton row w60" />
          <span className="skeleton row w80" />
          <span className="skeleton row w60" />
        </div>
      </div>
    );
  }

  if (!latest) {
    return (
      <div className="stack-stage" aria-hidden="true">
        <div className="inv-card inv-mid">
          <div className="inv-label">Treasury checks</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
            <span className="rate-row">
              <span className="rate-check">
                <Check />
              </span>
              Signature <strong>ML-DSA-65</strong>
            </span>
            <span className="rate-row">
              <span className="rate-check">
                <Check />
              </span>
              Price guard <strong>{guard ? (guard.paused ? "Paused" : "Active") : "—"}</strong>
            </span>
          </div>
        </div>
        <div className="inv-card inv-front">
          <div className="inv-label">Latest invoice</div>
          <p className="card-copy-sm" style={{ marginTop: 14 }}>
            No invoices on this deployment yet. Create the first one and it shows up here.
          </p>
        </div>
      </div>
    );
  }

  const paid = isPaid(latest);
  const amount = formatStroops(latest.amount_paid !== "0" ? latest.amount_paid : latest.amount_expected);

  return (
    <div className="stack-stage" aria-hidden="true">
      <div className="inv-card inv-back">
        <div className="inv-label">Payment terms</div>
        <div className="inv-line" style={{ borderTop: 0, marginTop: 6 }}>
          <span>Due</span>
          <strong>{dueLabel(latest.due_timestamp)}</strong>
        </div>
      </div>

      <div className="inv-card inv-mid">
        <div className="inv-label">Treasury checks</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
          <span className="rate-row">
            <span className="rate-check">
              <Check />
            </span>
            Proofs verified <strong>{pq?.verificationCount ?? "—"}</strong>
          </span>
          <span className="rate-row">
            <span className="rate-check">
              <Check />
            </span>
            Price guard <strong>{guard ? (guard.paused ? "Paused" : "Active") : "—"}</strong>
          </span>
        </div>
      </div>

      <div className="inv-card inv-front">
        <div className="inv-label">Invoice no {latest.invoice_id}</div>
        <div className="inv-parties">
          <div className="inv-party">
            <span className="chip chip-iris" />
            <span>
              <strong>{short(latest.merchant, 4, 4)}</strong>
              <small>Merchant</small>
            </span>
          </div>
          <div className="inv-party">
            <span className="chip chip-leaf" />
            <span>
              <strong>{latest.client_ref || "—"}</strong>
              <small>Client reference</small>
            </span>
          </div>
        </div>
        <div className="inv-lines">
          <div className="inv-line">
            <span>Invoice address</span>
            <strong className="mono">
              {latest.muxed_strkey ? short(latest.muxed_strkey, 6, 5) : "—"}
            </strong>
          </div>
          <div className="inv-line">
            <span>Settlement asset</span>
            <strong>{latest.asset_symbol}</strong>
          </div>
          <div className="inv-line">
            <span>Status</span>
            <strong>{paid ? "Settled" : "Pending"}</strong>
          </div>
        </div>
        <div className="inv-total">
          <span>Total</span>
          <strong>
            {amount} {latest.asset_symbol}
          </strong>
        </div>
        <div className="inv-sign">
          <span className="hand">{paid ? "settled on-chain" : "awaiting payment"}</span>
          <span className="rate-check" style={paid ? undefined : { background: "var(--concrete)" }}>
            <Check />
          </span>
        </div>
      </div>
    </div>
  );
}
