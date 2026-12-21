"use client";

import { ReceiptText } from "lucide-react";

import { useState } from "react";
import { Check, Copy, Play } from "lucide-react";
import Link from "next/link";
import deployments from "@/lib/deployments.json";
import { useOctuol } from "@/components/octuol/Provider";
import { ResultBanner } from "@/components/octuol/ResultBanner";
import {
  encodeWBrowser,
  formatStroops,
  isPaid,
  short,
  type InvoiceRow,
} from "@/components/octuol/types";

export default function InvoicesPage() {
  const { status, sandboxBusy, runSandbox, copy, copiedKey } = useOctuol();
  const routerId = deployments.contracts.muxedInvoiceRouter;

  const [invoiceId, setInvoiceId] = useState("");
  const [clientRef, setClientRef] = useState("");
  const [amount, setAmount] = useState("");
  const derivedW = encodeWBrowser(routerId, invoiceId);

  const invoices: InvoiceRow[] = status?.invoices ?? [];

  return (
    <main className="main">
      <div className="container">
        <header className="page-head product-head product-invoices">
          <div className="product-intro">
            <h1>Invoices</h1>
            <p>Create and track invoices on Stellar. Design a PDF separately with your own branding.</p>
            <div className="product-actions">
              <Link href="/invoices/designer" className="btn btn-primary">Design a PDF</Link>
              <a href="#invoice-form" className="btn btn-outline">Create a testnet invoice</a>
            </div>
          </div>
          <div className="product-emblem" aria-hidden="true">
            <ReceiptText strokeWidth={1.4} />
          </div>
        </header>

        <ResultBanner />

        <div className="grid grid-12" style={{ marginTop: 20 }}>
          <section id="invoice-form" className="card span-5 stack fade-up">
            <div>
              <h2 className="card-title">Create an invoice</h2>
              <p className="card-copy-sm" style={{ marginTop: 8 }}>
                Each 64-bit invoice ID maps onto the single router contract{" "}
                <span className="mono">{short(routerId, 6, 6)}</span>. No contract is deployed per
                invoice.
              </p>
            </div>

            <div className="field">
              <label htmlFor="invoice-id">Invoice ID (u64)</label>
              <input
                id="invoice-id"
                className="input mono"
                inputMode="numeric"
                placeholder="Numeric ID, e.g. 20310630"
                value={invoiceId}
                onChange={(e) => setInvoiceId(e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>

            <div className="field">
              <label htmlFor="client-ref">Client PO reference</label>
              <input
                id="client-ref"
                className="input"
                placeholder="Your PO reference"
                value={clientRef}
                onChange={(e) => setClientRef(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="amount">Settlement amount (XLM)</label>
              <input
                id="amount"
                className="input mono"
                inputMode="decimal"
                placeholder="Amount in XLM"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>

            <div className="addr-block">
              <div className="addr-head">
                <span>W… invoice address</span>
                {derivedW && (
                  <button
                    type="button"
                    className="copy-btn"
                    onClick={() => copy("derivedW", derivedW, "Invoice address copied")}
                  >
                    {copiedKey === "derivedW" ? <Check /> : <Copy />}
                    {copiedKey === "derivedW" ? "Copied" : "Copy"}
                  </button>
                )}
              </div>
              <div className="addr-value">
                {derivedW || "Enter a numeric invoice ID to derive its address."}
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-block btn-lg"
              disabled={sandboxBusy !== null || !derivedW || !clientRef.trim() || !(Number(amount) > 0)}
              onClick={() =>
                runSandbox("create_and_settle", {
                  invoiceId,
                  clientRef,
                  amountXlm: Number(amount),
                })
              }
            >
              <Play aria-hidden="true" />
              {sandboxBusy === "create_and_settle"
                ? "Creating and settling…"
                : "Create & settle on Testnet"}
            </button>
          </section>

          <section className="card-plain span-7 fade-up d1">
            <div className="row-between" style={{ marginBottom: 18 }}>
              <h2 className="card-title-sm">Recent invoices</h2>
              <span className="card-copy-sm">ID read from the muxed address</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Client PO</th>
                    <th>W… address</th>
                    <th>Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const paid = isPaid(inv);
                    return (
                      <tr key={inv.invoice_id}>
                        <td className="cell-inv">#{inv.invoice_id}</td>
                        <td className="cell-strong">{inv.client_ref}</td>
                        <td className="cell-muted">
                          {inv.muxed_strkey ? short(inv.muxed_strkey, 6, 5) : "—"}
                        </td>
                        <td className="cell-strong">
                          {formatStroops(inv.amount_paid || inv.amount_expected)} {inv.asset_symbol}
                        </td>
                        <td>
                          <span className={paid ? "tag tag-blue" : "tag"}>
                            {paid && <Check aria-hidden="true" />}
                            {paid ? "Settled" : "Pending"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {invoices.length === 0 && !status && (
                    <tr>
                      <td colSpan={5} style={{ paddingTop: 18, paddingBottom: 8 }}>
                        <span className="skeleton row w80" aria-label="Loading invoices" />
                        <span className="skeleton row w60" />
                        <span className="skeleton row w80" />
                      </td>
                    </tr>
                  )}
                  {invoices.length === 0 && status && (
                    <tr>
                      <td colSpan={5} className="empty-cell">
                        No invoices yet. Create a testnet invoice to see it here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
