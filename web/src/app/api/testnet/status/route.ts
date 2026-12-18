import { NextResponse } from "next/server";
import {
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

async function simRead(contractId: string, method: string, args: unknown[] = []) {
  try {
    const account = await server.getAccount(READ_SOURCE);
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(contract.call(method, ...(args as never[])))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) return null;
    return scValToNative(sim.result.retval);
  } catch {
    return null;
  }
}

export async function GET() {
  const c = deployments.contracts;
  try {
    const [latestLedger, pqState, routerStats, invoiceIds, oracleCfg, reflXlm, reflUsdc, reflEur] =
      await Promise.all([
        server.getLatestLedger().catch(() => null),
        simRead(c.pqSmartAccount, "get_state"),
        simRead(c.muxedInvoiceRouter, "get_stats"),
        simRead(c.muxedInvoiceRouter, "list_invoice_ids"),
        simRead(c.oraclePriceGuard, "get_config"),
        simRead(c.reflectorCexOracle, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("XLM")])]),
        simRead(c.reflectorCexOracle, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("USDC")])]),
        simRead(c.reflectorFxOracle, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("EUR")])]),
      ]);

    const recentIds: bigint[] = Array.isArray(invoiceIds)
      ? invoiceIds.slice(-10).reverse()
      : [];
    const invoices = (
      await Promise.all(
        recentIds.map((id) =>
          simRead(c.muxedInvoiceRouter, "get_invoice", [nativeToScVal(BigInt(id), { type: "u64" })])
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

    return NextResponse.json(
      toSafeJson({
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
      })
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
