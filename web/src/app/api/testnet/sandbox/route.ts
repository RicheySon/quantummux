import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import {
  Keypair,
  Networks,
  Contract,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  scValToNative,
  Address,
  rpc,
} from "@stellar/stellar-sdk";
import deployments from "@/lib/deployments.json";
import { TESTNET_RPC_URL, encodeMuxedContractW, explorerTxUrl, toSafeJson } from "@/lib/stellar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const server = new rpc.Server(TESTNET_RPC_URL);

async function fundFriendbot(pub: string) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${pub}`);
  if (!res.ok) {
    const t = await res.text();
    if (!t.includes("createAccountAlreadyExist")) {
      throw new Error(`Friendbot error: ${res.status} ${t}`);
    }
  }
}

async function invokeTx(signer: Keypair, contractId: string, method: string, args: unknown[] = []) {
  const account = await server.getAccount(signer.publicKey());
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...(args as never[])))
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sendRes = await server.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`sendTransaction failed (${method})`);
  }

  for (let i = 0; i < 35; i++) {
    await new Promise((r) => setTimeout(r, 1100));
    const getRes = await server.getTransaction(sendRes.hash);
    if (getRes.status === "SUCCESS") {
      let retval: unknown = null;
      if (getRes.returnValue) {
        try {
          retval = scValToNative(getRes.returnValue);
        } catch {
          retval = null;
        }
      }
      return {
        hash: sendRes.hash,
        ledger: getRes.ledger,
        createdAt: getRes.createdAt,
        retval,
        explorer: explorerTxUrl(sendRes.hash),
      };
    }
    if (getRes.status === "FAILED") {
      throw new Error(`Transaction failed on-chain (${method}): ${sendRes.hash}`);
    }
  }
  throw new Error(`Timed out confirming ${method}`);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body?.action || "");
    const c = deployments.contracts;

    const ephemeral = Keypair.random();
    await fundFriendbot(ephemeral.publicKey());

    if (action === "check_oracle") {
      const symbol = body?.symbol === "USDC" ? "USDC" : "XLM";
      const tx = await invokeTx(ephemeral, c.oraclePriceGuard, "check_price", [
        nativeToScVal(symbol, { type: "symbol" }),
      ]);
      return NextResponse.json(
        toSafeJson({
          ok: true,
          action,
          symbol,
          payer: ephemeral.publicKey(),
          tx,
        })
      );
    }

    if (action === "create_and_settle") {
      const invoiceId = BigInt(
        body?.invoiceId && /^\d+$/.test(String(body.invoiceId))
          ? body.invoiceId
          : 20260000 + Math.floor(Math.random() * 899999 + 100000)
      );
      const clientRef = String(body?.clientRef || `PO-2026-B2B-${invoiceId}`).slice(0, 40);
      const amountXlm = Math.min(Math.max(Number(body?.amountXlm || 2.5), 0.1), 50);
      const amountStroops = BigInt(Math.round(amountXlm * 1e7));
      const dueTs = BigInt(Math.floor(Date.now() / 1000) + 86400);
      const muxedW = encodeMuxedContractW(c.muxedInvoiceRouter, invoiceId);
      const muxedScVal = Address.fromString(muxedW).toScVal();

      const createTx = await invokeTx(ephemeral, c.muxedInvoiceRouter, "create_invoice", [
        new Address(ephemeral.publicKey()).toScVal(),
        nativeToScVal(invoiceId, { type: "u64" }),
        nativeToScVal(clientRef, { type: "string" }),
        nativeToScVal("XLM", { type: "symbol" }),
        nativeToScVal(amountStroops, { type: "i128" }),
        nativeToScVal(dueTs, { type: "u64" }),
        nativeToScVal(6, { type: "u32" }),
      ]);

      const settleTx = await invokeTx(ephemeral, c.muxedInvoiceRouter, "settle_muxed_invoice", [
        new Address(ephemeral.publicKey()).toScVal(),
        muxedScVal,
        nativeToScVal(amountStroops, { type: "i128" }),
        nativeToScVal(false, { type: "bool" }),
      ]);

      return NextResponse.json(
        toSafeJson({
          ok: true,
          action,
          invoiceId: invoiceId.toString(),
          clientRef,
          muxedW,
          amountXlm,
          payer: ephemeral.publicKey(),
          createTx,
          settleTx,
        })
      );
    }

    if (action === "cctp_inflow") {
      // record_cctp_inflow only accepts the configured cctp_forwarder. The server holds no relayer key,
      // so the sandbox runs a live simulation from a fresh account and reports whether the contract rejects it.
      const cfg = deployments.contracts as Record<string, string>;
      const invoiceId = BigInt(20260000 + Math.floor(Math.random() * 899999 + 100000));
      const muxedW = encodeMuxedContractW(c.muxedInvoiceRouter, invoiceId);
      const account = await server.getAccount(deployments.deployerPublic);
      const simTx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(
          new Contract(c.muxedInvoiceRouter).call(
            "record_cctp_inflow",
            new Address(ephemeral.publicKey()).toScVal(),
            Address.fromString(muxedW).toScVal(),
            nativeToScVal(15_000_000n, { type: "i128" }),
            nativeToScVal(6, { type: "u32" }),
            nativeToScVal(BigInt(Math.floor(Date.now() / 1000)), { type: "u64" }),
            nativeToScVal(crypto.createHash("sha256").update(String(invoiceId)).digest(), { type: "bytes" })
          )
        )
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(simTx);
      const simError = rpc.Api.isSimulationError(sim) ? String(sim.error) : null;
      const rejected = !!simError && (simError.includes("#11") || simError.includes("UnauthorizedRelayer"));
      return NextResponse.json(
        toSafeJson({
          ok: true,
          action,
          mode: "simulation",
          caller: ephemeral.publicKey(),
          configuredRelayer: cfg.configuredCctpRelayer,
          unauthorizedCallerRejected: rejected,
          contractError: simError ? simError.slice(0, 300) : null,
          recordedAuthorizedInflowTx: deployments.verifiedTransactions.cctpDomain27Inflow,
          note:
            "No state changed. record_cctp_inflow rejects any caller other than the configured cctp_forwarder (UnauthorizedRelayer #11). The configured relayer on this deployment is a project-run stand-in account, not Circle's CctpForwarder.",
        })
      );
    }

    return NextResponse.json({ ok: false, error: "Unknown action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Sandbox execution failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
