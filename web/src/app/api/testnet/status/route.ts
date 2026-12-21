import { NextResponse } from "next/server";
import {
  Account,
  Contract,
  Networks,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  scValToNative,
  xdr,
  rpc,
} from "@stellar/stellar-sdk";
import deployments from "@/lib/deployments.json";
import { TESTNET_RPC_URL, toSafeJson } from "@/lib/stellar";

export const dynamic = "force-dynamic";

const server = new rpc.Server(TESTNET_RPC_URL);
const READ_SOURCE = deployments.deployerPublic;

// Short-lived snapshot cache: navigation and refreshes stay instant, and the
// RPC is hit at most once per TTL window instead of once per page view.
const CACHE_TTL_MS = 15_000;
let snapshot: { at: number; body: unknown } | null = null;
let inflight: Promise<unknown> | null = null;

const RPC_TIMEOUT_MS = 9_000;

async function withTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), RPC_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function simRead(
  contractId: string,
  method: string,
  args: unknown[] = [],
  sequence?: string
) {
  try {
    const source = sequence
      ? new Account(READ_SOURCE, sequence)
      : await withTimeout(server.getAccount(READ_SOURCE), "getAccount");
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(contract.call(method, ...(args as never[])))
      .setTimeout(30)
      .build();
    const sim = await withTimeout(server.simulateTransaction(tx), method);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) return null;
    return scValToNative(sim.result.retval);
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  if (!fresh && snapshot && Date.now() - snapshot.at < CACHE_TTL_MS) {
    return NextResponse.json(snapshot.body, {
      headers: { "Cache-Control": "no-store", "X-Octuol-Cache": "hit" },
    });
  }
  if (!fresh && inflight) {
    try {
      const body = await inflight;
      return NextResponse.json(body, {
        headers: { "Cache-Control": "no-store", "X-Octuol-Cache": "shared" },
      });
    } catch {
      /* fall through to a fresh read */
    }
  }

  const work = buildSnapshot();
  inflight = work;
  try {
    const body = await work;
    const usable = Boolean((body as { routerStats?: unknown }).routerStats);
    // Keep a usable snapshot for the TTL window; retry quickly if RPC returned nothing.
    snapshot = { at: Date.now() - (usable ? 0 : CACHE_TTL_MS - 2_000), body };
    return NextResponse.json(body, {
      headers: { "Cache-Control": "no-store", "X-Octuol-Cache": "miss" },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  } finally {
    if (inflight === work) inflight = null;
  }
}

async function buildSnapshot() {
  const c = deployments.contracts;
  try {
    const sequence = await withTimeout(server.getAccount(READ_SOURCE), "getAccount")
      .then((acc) => acc.sequenceNumber())
      .catch(() => undefined);
    const [latestLedger, pqState, routerStats, invoiceIds, oracleCfg, reflXlm, reflUsdc, reflEur] =
      await Promise.all([
        server.getLatestLedger().catch(() => null),
        simRead(c.pqSmartAccount, "get_state", [], sequence),
        simRead(c.muxedInvoiceRouter, "get_stats", [], sequence),
        simRead(c.muxedInvoiceRouter, "list_invoice_ids", [], sequence),
        simRead(c.oraclePriceGuard, "get_config", [], sequence),
        simRead(c.reflectorCexOracle, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("XLM")])], sequence),
        simRead(c.reflectorCexOracle, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("USDC")])], sequence),
        simRead(c.reflectorFxOracle, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("EUR")])], sequence),
      ]);

    const recentIds: bigint[] = Array.isArray(invoiceIds)
      ? invoiceIds.slice(-10).reverse()
      : [];
    const invoices = (
      await Promise.all(
        recentIds.map((id) =>
          simRead(c.muxedInvoiceRouter, "get_invoice", [nativeToScVal(BigInt(id), { type: "u64" })], sequence)
        )
      )
    ).filter(Boolean);

    // Strip huge raw 1952-byte pk array from pqState for compact JSON, keep hex preview
    const pqSummary = pqState
      ? {
          admin: pqState.admin,
          pqKeyHashHex: Buffer.from(pqState.pq_key_hash).toString("hex"),
          pqPublicKeyBytes: pqState.pq_public_key?.length ?? 1952,
          highValueThreshold: pqState.high_value_threshold,
          nonce: pqState.nonce,
          totalReleased: pqState.total_released,
          verificationCount: pqState.verification_count,
          token: pqState.token,
        }
      : null;

    return toSafeJson({
        ok: true,
        fetchedAt: new Date().toISOString(),
        latestLedger: latestLedger
          ? {
              id: latestLedger.id,
              sequence: latestLedger.sequence,
              protocolVersion: latestLedger.protocolVersion,
              closeTime: (latestLedger as unknown as Record<string, unknown>).closeTime ?? null,
              closeTimeMs:
                ((latestLedger as unknown as Record<string, Record<string, Record<string, Record<string, Record<string, unknown>>>>> )
                  ?.headerXdr?.scp_value?.ext?.signed_ms?.close_time_ms) ?? null,
            }
          : null,
        pqState: pqSummary,
        routerStats,
        oracleConfig: oracleCfg,
        reflectorPrices: {
          XLM: reflXlm,
          USDC: reflUsdc,
          EUR: reflEur,
        },
        invoices,
        deployments,
      });
  } catch (err: unknown) {
    throw err instanceof Error ? err : new Error("Unknown error");
  }
}
