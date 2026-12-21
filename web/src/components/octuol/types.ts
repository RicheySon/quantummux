import { StrKey } from "@stellar/stellar-sdk";

export type TabId = "overview" | "router" | "pq" | "oracle" | "cctp";

export interface InvoiceRow {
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

export interface StatusData {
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

export interface PqRun {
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
}

export interface SandboxState {
  busy: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  run: (action: "create_and_settle" | "check_oracle" | "cctp_inflow") => void;
}

/** Deterministic CAP-84 W... muxed contract address for a 64-bit invoice id. */
export function encodeWBrowser(contractId: string, invoiceIdStr: string): string {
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

export function short(s: string, h = 6, t = 6) {
  if (!s || s.length <= h + t + 3) return s;
  return `${s.slice(0, h)}…${s.slice(-t)}`;
}

export function formatPrice14(p?: string) {
  if (!p) return "—";
  return `$${(Number(p) / 1e14).toFixed(6)}`;
}

export function formatStroops(s?: string) {
  if (!s) return "0.00";
  return (Number(s) / 1e7).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function isPaid(inv: InvoiceRow) {
  return (
    inv.status === "Paid" ||
    (typeof inv.status === "object" && inv.status?.tag === "Paid") ||
    Number(inv.amount_paid) > 0
  );
}
