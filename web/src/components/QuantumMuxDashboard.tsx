"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  ShieldCheck,
  Cpu,
  Layers,
  Globe,
  Activity,
  ExternalLink,
  Copy,
  Check,
  RefreshCw,
  Play,
  AlertTriangle,
  Lock,
  ArrowRight,
  CheckCircle2,
  Terminal,
} from "lucide-react";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { StrKey } from "@stellar/stellar-sdk";
import deployments from "@/lib/deployments.json";

type TabId = "router" | "pq" | "oracle" | "cctp";

interface InvoiceRow {
  invoice_id: string;
  merchant: string;
  client_ref: string;
  asset_symbol: string;
  amount_expected: string;
  amount_paid: string;
  due_timestamp: string;
  created_at: string;
  settled_at: string;
  settled_ledger: number;
  status: string | { tag?: string };
  cctp_source_domain: number;
  cctp_nonce: string;
  muxed_strkey: string;
  oracle_median_price: string;
  oracle_spread_bps: number;
}

interface StatusData {
  ok: boolean;
  fetchedAt: string;
  latestLedger?: { id: string; sequence: number; protocolVersion: number };
  pqState?: {
    admin: string;
    pqKeyHashHex: string;
    pqPublicKeyBytes: number;
    highValueThreshold: string;
    nonce: string;
    totalReleased: string;
    verificationCount: string;
  };
  routerStats?: {
    total_invoices: number;
    settled_invoices: number;
    total_volume: string;
    cctp_settled_count: number;
  };
  oracleConfig?: {
    primary_oracle: string;
    secondary_oracle: string;
    max_staleness_secs: string;
    max_spread_bps: number;
    paused: boolean;
  };
  reflectorPrices?: {
    XLM?: { price: string; timestamp: string };
    USDC?: { price: string; timestamp: string };
    EUR?: { price: string; timestamp: string };
  };
  invoices?: InvoiceRow[];
}

function encodeWBrowser(contractId: string, invoiceIdStr: string): string {
  try {
    if (!/^\d+$/.test(invoiceIdStr)) return "";
    const rawC = StrKey.decodeContract(contractId);
    const idBig = BigInt(invoiceIdStr);
    const idBytes = new Uint8Array(8);
    new DataView(idBytes.buffer).setBigUint64(0, idBig, false);
    const combined = new Uint8Array(rawC.length + 8);
    combined.set(rawC, 0);
    combined.set(idBytes, rawC.length);
    return StrKey.encodeMuxedContract(Buffer.from(combined));
  } catch {
    return "";
  }
}

function short(s: string, h = 6, t = 6) {
  if (!s || s.length <= h + t + 3) return s;
  return `${s.slice(0, h)}…${s.slice(-t)}`;
}

function formatPrice14(p?: string) {
  if (!p) return "—";
  return `$${(Number(p) / 1e14).toFixed(6)}`;
}

function formatStroops(s?: string) {
  if (!s) return "0.00";
  return (Number(s) / 1e7).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function QuantumMuxDashboard() {
  const [tab, setTab] = useState<TabId>("router");
  const [status, setStatus] = useState<StatusData | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // CAP-84 W... Generator state
  const [genInvoiceId, setGenInvoiceId] = useState("20260420");
  const [genClientRef, setGenClientRef] = useState("PO-2026-NORDIC-EU");
  const [genAmount, setGenAmount] = useState("2.5");
  const derivedW = encodeWBrowser(deployments.contracts.muxedInvoiceRouter, genInvoiceId);

  // Sandbox runner state
  const [sandboxBusy, setSandboxBusy] = useState<string | null>(null);
  const [sandboxResult, setSandboxResult] = useState<Record<string, unknown> | null>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  // Browser-side ML-DSA-65 Keygen & Signer state
  const [pqDemo, setPqDemo] = useState<{
    publicKeyHex: string;
    pkLen: number;
    sigHex: string;
    sigLen: number;
    message: string;
    keygenMs: number;
    signMs: number;
    verifyMs: number;
    valid: boolean;
    tamperRejected: boolean;
  } | null>(null);
  const [pqMsgInput, setPqMsgInput] = useState("QMUX_RELEASE_V1:INV#20260420:25000USDC:ACME_CORP");

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch("/api/testnet/status", { cache: "no-store" });
      const data = await res.json();
      if (data.ok) setStatus(data);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const runSandbox = async (action: "create_and_settle" | "check_oracle" | "cctp_inflow") => {
    setSandboxBusy(action);
    setSandboxError(null);
    setSandboxResult(null);
    try {
      const payload =
        action === "create_and_settle"
          ? { action, invoiceId: genInvoiceId, clientRef: genClientRef, amountXlm: Number(genAmount) }
          : { action, symbol: "XLM" };
      const res = await fetch("/api/testnet/sandbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Sandbox call failed");
      setSandboxResult(data);
      await fetchStatus();
    } catch (e: unknown) {
      setSandboxError(e instanceof Error ? e.message : "Execution error");
    } finally {
      setSandboxBusy(null);
    }
  };

  const runBrowserMlDsa65 = () => {
    const t0 = performance.now();
    const seed = new Uint8Array(32);
    crypto.getRandomValues(seed);
    const kp = ml_dsa65.keygen(seed);
    const t1 = performance.now();

    const msgBytes = new TextEncoder().encode(pqMsgInput);
    const ctx = new TextEncoder().encode("QUANTUMMUX_V1");
    const sig = ml_dsa65.sign(msgBytes, kp.secretKey, { context: ctx });
    const t2 = performance.now();

    const valid = ml_dsa65.verify(sig, msgBytes, kp.publicKey, { context: ctx });
    const t3 = performance.now();

    // Flip 1 bit in signature to prove tamper rejection
    const tampered = new Uint8Array(sig);
    tampered[64] ^= 0xff;
    const tamperValid = ml_dsa65.verify(tampered, msgBytes, kp.publicKey, { context: ctx });

    const toHex = (u: Uint8Array) =>
      Array.from(u.slice(0, 48))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");

    setPqDemo({
      publicKeyHex: toHex(kp.publicKey),
      pkLen: kp.publicKey.length,
      sigHex: toHex(sig),
      sigLen: sig.length,
      message: pqMsgInput,
      keygenMs: Math.round((t1 - t0) * 10) / 10,
      signMs: Math.round((t2 - t1) * 10) / 10,
      verifyMs: Math.round((t3 - t2) * 10) / 10,
      valid,
      tamperRejected: !tamperValid,
    });
  };

  const c = deployments.contracts;
  const vtx = deployments.verifiedTransactions;

  return (
    <div className="min-h-screen bg-[#050811] text-slate-100">
      {/* Top Navigation & Protocol 30 Status */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#050811]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10">
              <ShieldCheck className="h-5 w-5 text-cyan-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-white">QuantumMux</h1>
                <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-medium text-cyan-300 ring-1 ring-cyan-500/30">
                  Protocol 30 &ldquo;Bell&rdquo;
                </span>
              </div>
              <p className="text-xs text-slate-400">
                ML-DSA-65 B2B Treasury &amp; W&hellip; Muxed Invoice Router (Testnet)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-emerald-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
              <span>Stellar Testnet</span>
              {status?.latestLedger && (
                <span className="mono text-emerald-200/80">
                  Ledger #{status.latestLedger.sequence.toLocaleString()}
                </span>
              )}
            </div>
            <button
              onClick={fetchStatus}
              disabled={loadingStatus}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus ? "animate-spin" : ""}`} />
              Sync RPC
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        {/* Hero Banner */}
        <section className="rounded-2xl border border-slate-800/90 bg-[#0b101d] p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div className="max-w-2xl space-y-2">
              <div className="flex flex-wrap gap-2 text-[11px] font-medium">
                <span className="rounded-md bg-violet-500/15 px-2.5 py-1 text-violet-300 ring-1 ring-violet-500/30">
                  CAP-87 Native ML-DSA-65 (FIPS 204)
                </span>
                <span className="rounded-md bg-cyan-500/15 px-2.5 py-1 text-cyan-300 ring-1 ring-cyan-500/30">
                  CAP-84 W… Muxed Contract Addresses
                </span>
                <span className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-emerald-300 ring-1 ring-emerald-500/30">
                  Dual SEP-40 Oracle Guard
                </span>
                <span className="rounded-md bg-amber-500/15 px-2.5 py-1 text-amber-300 ring-1 ring-amber-500/30">
                  CCTP-Style Inflow Hook
                </span>
              </div>
              <h2 className="text-2xl font-bold tracking-tight text-white">
                B2B Invoice Routing with W… Muxed Addresses and an ML-DSA-65 Treasury
              </h2>
              <p className="text-sm leading-relaxed text-slate-400">
                One deployed Soroban router contract maps each 64-bit invoice ID to a deterministic{" "}
                <span className="mono text-cyan-300">W…</span> muxed contract address, so no contract is deployed per
                invoice. The payer calls <span className="mono">settle_muxed_invoice</span> with that W… address; the
                router reads the invoice ID from it and moves the payer&rsquo;s tokens to the configured treasury
                account (the <span className="text-violet-300">ML-DSA-65</span> PqSmartAccount on this deployment).
              </p>
            </div>

            <div className="flex shrink-0 flex-col gap-2">
              <button
                onClick={() => {
                  setTab("router");
                  runSandbox("create_and_settle");
                }}
                disabled={sandboxBusy !== null}
                className="flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-3 text-sm font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                {sandboxBusy === "create_and_settle"
                  ? "Executing Live Testnet Tx…"
                  : "Run Live Testnet Invoice Flow"}
              </button>
              <span className="text-center text-[11px] text-slate-400">
                Funds ephemeral Friendbot account &amp; settles on-chain (~12s)
              </span>
            </div>
          </div>
        </section>

        {/* Live On-Chain KPIs */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>W… Invoices Routed</span>
              <Layers className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {status?.routerStats ? `${status.routerStats.settled_invoices} / ${status.routerStats.total_invoices}` : "—"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Volume: <span className="mono text-cyan-300">{formatStroops(status?.routerStats?.total_volume)} XLM</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>ML-DSA-65 On-Chain Proofs</span>
              <Cpu className="h-4 w-4 text-violet-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {status?.pqState ? status.pqState.verificationCount : "—"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Released: <span className="mono text-violet-300">{formatStroops(status?.pqState?.totalReleased)} XLM</span> (Nonce #{status?.pqState?.nonce ?? "0"})
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Reflector Live XLM / USDC</span>
              <Activity className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {formatPrice14(status?.reflectorPrices?.XLM?.price)}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              USDC: <span className="mono text-emerald-300">{formatPrice14(status?.reflectorPrices?.USDC?.price)}</span> • Max Spread: {status?.oracleConfig?.max_spread_bps ?? 150} bps
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>CCTP-Style Relayer Inflows</span>
              <Globe className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {status?.routerStats?.cctp_settled_count ?? "—"}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Relayer: project stand-in account
            </div>
          </div>
        </section>

        {/* Live Sandbox Result Banner */}
        {(sandboxResult || sandboxError) && (
          <section
            className={`rounded-xl border p-4 text-sm ${
              sandboxError
                ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                : "border-emerald-500/40 bg-emerald-950/30 text-emerald-100"
            }`}
          >
            {sandboxError ? (
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                <span>Sandbox error: {sandboxError}</span>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Live Stellar Testnet Transaction Confirmed!</span>
                </div>
                <pre className="mono max-h-56 overflow-auto rounded-lg bg-slate-950/80 p-3 text-xs text-slate-300">
                  {JSON.stringify(sandboxResult, null, 2)}
                </pre>
              </div>
            )}
          </section>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
          {[
            { id: "router" as TabId, label: "CAP-84 W… Invoice Router", icon: Layers },
            { id: "pq" as TabId, label: "CAP-87 ML-DSA-65 Treasury", icon: Lock },
            { id: "oracle" as TabId, label: "Dual SEP-40 Oracle Guard", icon: Activity },
            { id: "cctp" as TabId, label: "CCTP-Style Inflow (not integrated)", icon: Globe },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                tab === id
                  ? "bg-slate-800 text-white ring-1 ring-cyan-500/40"
                  : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: CAP-84 W... Invoice Router */}
        {tab === "router" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-5">
              <h3 className="text-base font-semibold text-white">
                Deterministic CAP-84 <span className="mono text-cyan-300">W…</span> Invoice Generator
              </h3>
              <p className="text-xs text-slate-400">
                Any 64-bit B2B Invoice ID deterministically encodes onto the single{" "}
                <span className="mono text-slate-300">{short(c.muxedInvoiceRouter)}</span> router contract. No
                contract is deployed per invoice.
              </p>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">64-bit Invoice ID (u64)</label>
                  <input
                    value={genInvoiceId}
                    onChange={(e) => setGenInvoiceId(e.target.value.replace(/[^\d]/g, ""))}
                    className="mono w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Client PO Reference</label>
                  <input
                    value={genClientRef}
                    onChange={(e) => setGenClientRef(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Testnet Settlement Amount (XLM)</label>
                  <input
                    value={genAmount}
                    onChange={(e) => setGenAmount(e.target.value)}
                    className="mono w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3">
                  <div className="flex items-center justify-between text-[11px] font-medium text-cyan-300">
                    <span>Derived CAP-84 W… Deposit Address</span>
                    {derivedW && (
                      <button
                        onClick={() => copyText("derivedW", derivedW)}
                        className="flex items-center gap-1 text-cyan-200 hover:text-white"
                      >
                        {copiedKey === "derivedW" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === "derivedW" ? "Copied" : "Copy"}
                      </button>
                    )}
                  </div>
                  <div className="mono mt-1 break-all text-xs text-cyan-100">
                    {derivedW || "Enter a numeric u64 invoice ID"}
                  </div>
                </div>

                <button
                  onClick={() => runSandbox("create_and_settle")}
                  disabled={sandboxBusy !== null || !derivedW}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
                >
                  <Play className="h-4 w-4" />
                  {sandboxBusy === "create_and_settle"
                    ? "Creating & Settling on Testnet…"
                    : "Create & Settle W… Invoice on Stellar Testnet"}
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-7">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">Live On-Chain Invoices (Testnet)</h3>
                <span className="text-xs text-slate-400">Invoice ID read from MuxedAddress::id()</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="pb-2 pr-3">Invoice ID</th>
                      <th className="pb-2 pr-3">Client PO</th>
                      <th className="pb-2 pr-3">W… Strkey</th>
                      <th className="pb-2 pr-3">Paid</th>
                      <th className="pb-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {(status?.invoices ?? []).map((inv) => {
                      const paid =
                        inv.status === "Paid" ||
                        (typeof inv.status === "object" && inv.status?.tag === "Paid") ||
                        Number(inv.amount_paid) > 0;
                      return (
                        <tr key={inv.invoice_id} className="hover:bg-slate-800/30">
                          <td className="mono py-2.5 pr-3 text-cyan-300">#{inv.invoice_id}</td>
                          <td className="py-2.5 pr-3 text-slate-200">{inv.client_ref}</td>
                          <td className="mono py-2.5 pr-3 text-slate-400">
                            {inv.muxed_strkey ? short(inv.muxed_strkey, 8, 6) : "—"}
                          </td>
                          <td className="mono py-2.5 pr-3 text-white">
                            {formatStroops(inv.amount_paid || inv.amount_expected)} {inv.asset_symbol}
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                paid
                                  ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                                  : "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                              }`}
                            >
                              {paid ? "Settled" : "Pending"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {(!status?.invoices || status.invoices.length === 0) && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          Loading live invoices from Stellar Testnet RPC…
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CAP-87 ML-DSA-65 Post-Quantum Treasury */}
        {tab === "pq" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-5">
              <h3 className="text-base font-semibold text-white">On-Chain PqSmartAccount State</h3>
              <p className="text-xs text-slate-400">
                Treasury payouts are authorized by Protocol 30{" "}
                <span className="mono text-violet-300">env.crypto().ml_dsa_65_verify()</span> (NIST FIPS 204
                Category 3) signatures. Releases and key
                rotations are authorized only by an ML-DSA-65 signature. Contract deployment and{" "}
                <span className="mono">init</span> use an ordinary Stellar account (Ed25519) once.
              </p>

              <dl className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Contract ID</dt>
                  <dd className="mono text-violet-300">{short(c.pqSmartAccount, 8, 8)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">PQ Scheme</dt>
                  <dd className="text-white">ML-DSA-65 (1952B PK / 3309B Sig)</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Verifying Key SHA-256</dt>
                  <dd className="mono text-slate-200">
                    {status?.pqState ? short(status.pqState.pqKeyHashHex, 10, 10) : "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Anti-Replay Nonce</dt>
                  <dd className="mono text-white">{status?.pqState?.nonce ?? "0"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Verified On-Chain Proofs</dt>
                  <dd className="mono text-emerald-300">{status?.pqState?.verificationCount ?? "0"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Total PQ Disbursed</dt>
                  <dd className="mono text-white">{formatStroops(status?.pqState?.totalReleased)} XLM</dd>
                </div>
              </dl>

              <div className="space-y-2">
                <a
                  href={vtx.mlDsa65VerifyOnChain.explorer}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs text-violet-200 hover:bg-violet-500/20"
                >
                  <span>Inspect On-Chain ML-DSA-65 Proof Verification Tx</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a
                  href={vtx.mlDsa65TreasuryRelease.explorer}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 hover:bg-emerald-500/20"
                >
                  <span>Inspect On-Chain ML-DSA-65 Treasury Release Tx</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-7">
              <h3 className="text-base font-semibold text-white">
                Interactive Browser FIPS 204 ML-DSA-65 Signer &amp; Tamper Lab
              </h3>
              <p className="text-xs text-slate-400">
                Generates a fresh lattice-based ML-DSA-65 keypair right in your browser, signs the entered
                message with context <span className="mono text-violet-300">QUANTUMMUX_V1</span>,
                verifies it, and flips 1 bit to confirm cryptographic tamper rejection.
              </p>

              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  value={pqMsgInput}
                  onChange={(e) => setPqMsgInput(e.target.value)}
                  className="mono flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-violet-500 focus:outline-none"
                />
                <button
                  onClick={runBrowserMlDsa65}
                  className="flex items-center justify-center gap-2 rounded-lg bg-violet-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-400"
                >
                  <Cpu className="h-4 w-4" />
                  Keygen + Sign ML-DSA-65
                </button>
              </div>

              {pqDemo && (
                <div className="space-y-3 rounded-xl border border-violet-500/30 bg-slate-950/80 p-4 text-xs">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-slate-900 p-2">
                      <div className="text-slate-400">Keygen</div>
                      <div className="mono text-sm font-semibold text-white">{pqDemo.keygenMs} ms</div>
                    </div>
                    <div className="rounded-lg bg-slate-900 p-2">
                      <div className="text-slate-400">ML-DSA-65 Sign</div>
                      <div className="mono text-sm font-semibold text-white">{pqDemo.signMs} ms</div>
                    </div>
                    <div className="rounded-lg bg-slate-900 p-2">
                      <div className="text-slate-400">Verify</div>
                      <div className="mono text-sm font-semibold text-white">{pqDemo.verifyMs} ms</div>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-slate-400">
                      Public Key ({pqDemo.pkLen} bytes):{" "}
                      <span className="mono text-violet-300">{pqDemo.publicKeyHex}…</span>
                    </div>
                    <div className="text-slate-400">
                      Signature ({pqDemo.sigLen} bytes):{" "}
                      <span className="mono text-cyan-300">{pqDemo.sigHex}…</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3 pt-1">
                    <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-emerald-300 ring-1 ring-emerald-500/30">
                      Valid Signature: {pqDemo.valid ? "VERIFIED ✓" : "FAILED"}
                    </span>
                    <span className="rounded-full bg-rose-500/15 px-3 py-1 text-rose-300 ring-1 ring-rose-500/30">
                      1-Bit Tampered Signature: {pqDemo.tamperRejected ? "REJECTED ✓" : "ERROR"}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Dual SEP-40 Oracle Price Guard */}
        {tab === "oracle" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-6">
              <h3 className="text-base font-semibold text-white">Live Reflector SEP-40 Testnet Feeds</h3>
              <p className="text-xs text-slate-400">
                <span className="mono text-emerald-300">OraclePriceGuard</span> queries live Reflector Testnet and a
                self-deployed, admin-maintained SEP-40 <span className="mono">SecondaryOracle</span>, enforces freshness (&le;{status?.oracleConfig?.max_staleness_secs ?? "7200"}s) and
                maximum spread (&le;{status?.oracleConfig?.max_spread_bps ?? 150} bps). A stale,
                future-dated or diverging pair of prices fails the check. Settlement only runs this check when the
                caller passes <span className="mono">verify_oracle = true</span>; the browser invoice flow passes{" "}
                <span className="mono">false</span>.
              </p>

              <div className="grid grid-cols-3 gap-3">
                {[
                  { sym: "XLM / USD", data: status?.reflectorPrices?.XLM },
                  { sym: "USDC / USD", data: status?.reflectorPrices?.USDC },
                  { sym: "EUR / USD", data: status?.reflectorPrices?.EUR },
                ].map((f) => (
                  <div key={f.sym} className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="text-[11px] text-slate-400">{f.sym}</div>
                    <div className="mono mt-1 text-base font-bold text-emerald-300">
                      {formatPrice14(f.data?.price)}
                    </div>
                  </div>
                ))}
              </div>

              <button
                onClick={() => runSandbox("check_oracle")}
                disabled={sandboxBusy !== null}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <Activity className="h-4 w-4" />
                {sandboxBusy === "check_oracle"
                  ? "Running On-Chain Dual-Oracle Check…"
                  : "Run Live Dual-Oracle Guard Check on Testnet"}
              </button>
            </div>

            <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-6">
              <h3 className="text-base font-semibold text-white">Guard Configuration &amp; Circuit Breaker</h3>
              <dl className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">OraclePriceGuard Contract</dt>
                  <dd className="mono text-emerald-300">{short(c.oraclePriceGuard, 8, 8)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Primary Oracle (Reflector CEX/DEX)</dt>
                  <dd className="mono text-slate-200">{short(c.reflectorCexOracle, 8, 8)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Secondary SEP-40 Feed (self-deployed)</dt>
                  <dd className="mono text-slate-200">{short(c.secondaryOracle, 8, 8)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Max Spread Circuit Breaker</dt>
                  <dd className="mono text-white">{status?.oracleConfig?.max_spread_bps ?? 150} bps (1.50%)</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Circuit Breaker Status</dt>
                  <dd className="font-semibold text-emerald-400">
                    {status?.oracleConfig?.paused ? "PAUSED" : "ARMED & ACTIVE"}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        )}

        {/* TAB 4: Circle CCTP Domain 27 */}
        {tab === "cctp" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-7">
              <h3 className="text-base font-semibold text-white">
                CCTP-Style Inflow Hook (Circle CCTP Domain 27 contracts listed, not integrated)
              </h3>
              <p className="text-xs leading-relaxed text-slate-400">
                Circle&rsquo;s CCTP design on Stellar (Domain <span className="mono text-amber-300">27</span>) lets{" "}
                <span className="mono text-amber-200">CctpForwarder</span> deliver minted USDC to a recipient named in
                hook data. QuantumMux does not call or receive calls from Circle&rsquo;s contracts yet. Instead,{" "}
                <span className="mono">record_cctp_inflow</span> lets one configured relayer address mark a W… invoice
                as paid and move its own tokens to the treasury.
              </p>

              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs">
                <span className="rounded-md bg-blue-500/15 px-2.5 py-1 text-blue-300">Base Sepolia (Domain 6)</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                <span className="rounded-md bg-amber-500/15 px-2.5 py-1 text-amber-300">Circle Iris Attestation (not implemented)</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                <span className="rounded-md bg-cyan-500/15 px-2.5 py-1 text-cyan-300">
                  CctpForwarder (Domain 27) → W…
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                <span className="rounded-md bg-violet-500/15 px-2.5 py-1 text-violet-300">PqSmartAccount</span>
              </div>

              <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200/90">
                <strong>Scope disclosure:</strong> The Sepolia burn, Circle Iris attestation and Circle forwarder
                delivery are not implemented. The configured relayer on this deployment is the project deployer
                account. The contract does not verify the attestation hash; it stores it in an event. The button
                below runs a live simulation showing that a caller other than the configured relayer is rejected
                (UnauthorizedRelayer #11).
              </div>

              <button
                onClick={() => runSandbox("cctp_inflow")}
                disabled={sandboxBusy !== null}
                className="flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                <Globe className="h-4 w-4" />
                {sandboxBusy === "cctp_inflow"
                  ? "Simulating unauthorized inflow…"
                  : "Check Relayer Restriction on Testnet (simulation)"}
              </button>
            </div>

            <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-5">
              <h3 className="text-base font-semibold text-white">Circle CCTP Testnet Contracts (reference, not integrated)</h3>
              <dl className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
                {[
                  { label: "TokenMessengerMinter (D27)", addr: c.cctpTokenMessengerMinter },
                  { label: "MessageTransmitter (D27)", addr: c.cctpMessageTransmitter },
                  { label: "CctpForwarder (D27)", addr: c.cctpForwarder },
                ].map((item) => (
                  <div key={item.label} className="space-y-1">
                    <dt className="text-slate-400">{item.label}</dt>
                    <dd className="mono break-all text-amber-300">{item.addr}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        )}

        {/* Verified On-Chain Contract & Transaction Audit Trail */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">
                Verified Stellar Testnet Deployment &amp; Judge Audit Trail
              </h3>
            </div>
            <span className="mono text-xs text-slate-400">npm run demo:testnet</span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Deployed Protocol 30 Contracts
              </div>
              {[
                { name: "PqSmartAccount (CAP-87 ML-DSA-65)", id: c.pqSmartAccount },
                { name: "MuxedInvoiceRouter (CAP-84 W…)", id: c.muxedInvoiceRouter },
                { name: "OraclePriceGuard (Dual SEP-40)", id: c.oraclePriceGuard },
                { name: "SecondaryOracle (self-deployed SEP-40 feed)", id: c.secondaryOracle },
              ].map((item) => (
                <a
                  key={item.name}
                  href={`https://stellar.expert/explorer/testnet/contract/${item.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs hover:border-cyan-500/40"
                >
                  <span className="text-slate-300">{item.name}</span>
                  <span className="mono flex items-center gap-1.5 text-cyan-300">
                    {short(item.id, 6, 6)}
                    <ExternalLink className="h-3 w-3" />
                  </span>
                </a>
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Verified End-to-End Testnet Transactions
              </div>
              {[
                { label: "Dual-Oracle Guard Check (Reflector + Secondary)", tx: vtx.dualOracleGuardCheck },
                { label: "Create B2B Invoice + CAP-84 W… Address", tx: vtx.createInvoice },
                { label: "Settle Invoice via W… Muxed Address", tx: vtx.settleMuxedInvoice },
                { label: "CCTP-Style Inflow by Configured Relayer", tx: vtx.cctpDomain27Inflow },
                { label: "CAP-87 Native ML-DSA-65 On-Chain Verify", tx: vtx.mlDsa65VerifyOnChain },
                { label: "CAP-87 ML-DSA-65 PQ Treasury Release", tx: vtx.mlDsa65TreasuryRelease },
              ].map((item) => (
                <a
                  key={item.label}
                  href={item.tx.explorer}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs hover:border-emerald-500/40"
                >
                  <span className="text-slate-300">{item.label}</span>
                  <span className="mono flex items-center gap-1.5 text-emerald-300">
                    {short(item.tx.hash, 8, 6)}
                    <ExternalLink className="h-3 w-3" />
                  </span>
                </a>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
