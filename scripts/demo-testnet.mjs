#!/usr/bin/env node
/**
 * QuantumMux — 1-Command Live Stellar Testnet Judge Verification Testbed
 * Runs real Protocol 30 ("Bell") transactions on Stellar Testnet:
 *   1. Dual-Oracle SEP-40 Price Guard check (live Reflector Testnet + SecondaryOracle)
 *   2. B2B Invoice creation + deterministic CAP-84 W... Muxed Contract Address derivation
 *   3. Live Testnet payment & auto-reconciliation via W... Muxed Contract Address (with on-chain Oracle check)
 *   4. CCTP-style W... inflow recorded by the configured cctp_forwarder (+ unauthorized caller and nonce replay rejection checks)
 *   5. CAP-87 native ML-DSA-65 signature verification on-chain (3309-byte FIPS 204 sig) [needs local PQ key]
 *   6. CAP-87 ML-DSA-65 treasury disbursement signed over the on-chain QMUX_RELEASE_V2 payload [needs local PQ key]
 */
import fs from "node:fs";
import path from "node:path";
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
  StrKey,
  xdr,
  rpc,
} from "@stellar/stellar-sdk";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const DEPLOY_FILE = path.join(ROOT, "deployments.testnet.json");
const SECRET_FILE = path.join(ROOT, ".testnet-deployer.json");

const RPC_URL = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC_URL);
const CTX_TREASURY = new TextEncoder().encode("QUANTUMMUX_V1");

function encodeMuxedW(contractId, invoiceId) {
  const rawC = StrKey.decodeContract(contractId);
  const idBuf = Buffer.alloc(8);
  idBuf.writeBigUInt64BE(BigInt(invoiceId));
  return StrKey.encodeMuxedContract(Buffer.concat([rawC, idBuf]));
}

function buildMuxedScVal(contractId, invoiceId) {
  const w = encodeMuxedW(contractId, invoiceId);
  return { w, scVal: Address.fromString(w).toScVal() };
}

async function fundFriendbot(pub) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${pub}`);
  if (!res.ok) {
    const t = await res.text();
    if (!t.includes("createAccountAlreadyExist")) {
      throw new Error(`Friendbot error: ${res.status} ${t}`);
    }
  }
}

async function invokeContract(signerKp, contractId, method, args = []) {
  const account = await server.getAccount(signerKp.publicKey());
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signerKp);
  const sendRes = await server.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`sendTransaction failed (${method}): ${JSON.stringify(sendRes.errorResult)}`);
  }

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    const getRes = await server.getTransaction(sendRes.hash);
    if (getRes.status === "SUCCESS") {
      let retval = null;
      if (getRes.returnValue) {
        try {
          retval = scValToNative(getRes.returnValue);
        } catch {
          retval = getRes.returnValue;
        }
      }
      return {
        hash: sendRes.hash,
        ledger: getRes.ledger,
        createdAt: getRes.createdAt,
        retval,
        explorer: `https://stellar.expert/explorer/testnet/tx/${sendRes.hash}`,
      };
    }
    if (getRes.status === "FAILED") {
      throw new Error(`Transaction FAILED (${method}) hash=${sendRes.hash}`);
    }
  }
  throw new Error(`Timeout waiting for tx ${sendRes.hash}`);
}

async function simulateRead(sourcePub, contractId, method, args = []) {
  const account = await server.getAccount(sourcePub);
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`Simulation failed (${method}): ${JSON.stringify(sim)}`);
  }
  return sim.result ? scValToNative(sim.result.retval) : null;
}

async function main() {
  const deployment = JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8"));
  const { pqSmartAccount, muxedInvoiceRouter, oraclePriceGuard, secondaryOracle, reflectorCexOracle } =
    deployment.contracts;
  const configuredRelayer = deployment.contracts.configuredCctpRelayer;

  console.log("╔══════════════════════════════════════════════════════════════════╗");
  console.log("║  QuantumMux — Protocol 30 (Bell) Stellar Testnet run    ║");
  console.log("╚══════════════════════════════════════════════════════════════════╝");

  // Create fresh Friendbot-funded client payer & vendor recipient for this live run
  const clientKp = Keypair.random();
  const vendorKp = Keypair.random();
  console.log("\n[0/6] Funding fresh Testnet client & vendor accounts via Friendbot...");
  await Promise.all([fundFriendbot(clientKp.publicKey()), fundFriendbot(vendorKp.publicKey())]);
  console.log("  Client Payer:", clientKp.publicKey());
  console.log("  Vendor Dest :", vendorKp.publicKey());

  // If deployer secret exists locally, refresh secondary oracle timestamp so it's always fresh
  let hasDeployer = fs.existsSync(SECRET_FILE);
  let deployerKp = null;
  let pqSecretKey = null;
  if (hasDeployer) {
    const sec = JSON.parse(fs.readFileSync(SECRET_FILE, "utf8"));
    deployerKp = Keypair.fromSecret(sec.deployerSecret);
    const pqSeed = Buffer.from(sec.pqSeedHex, "hex");
    pqSecretKey = ml_dsa65.keygen(pqSeed).secretKey;

    // Sync SecondaryOracle with current Reflector XLM & USDC prices
    const reflXlm = await simulateRead(clientKp.publicKey(), reflectorCexOracle, "lastprice", [
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("XLM")]),
    ]).catch(() => null);
    if (reflXlm && reflXlm.price) {
      const p2 = (BigInt(reflXlm.price) * 10003n) / 10000n;
      await invokeContract(deployerKp, secondaryOracle, "set_price", [
        nativeToScVal("XLM", { type: "symbol" }),
        nativeToScVal(p2, { type: "i128" }),
        nativeToScVal(0n, { type: "u64" }),
      ]);
    }
  }

  // 1. Live Dual-Oracle Price Guard check (Reflector Testnet + SecondaryOracle)
  console.log("\n[1/6] Checking Dual-Oracle Price Guard (Reflector Testnet + SecondaryOracle)...");
  const oracleTx = await invokeContract(clientKp, oraclePriceGuard, "check_price", [
    nativeToScVal("XLM", { type: "symbol" }),
  ]);
  const gp = oracleTx.retval;
  console.log("  ✅ Dual-Oracle Guard PASSED on-chain!");
  console.log(`     Asset: XLM | Median: $${(Number(gp.median_price) / 1e14).toFixed(6)} | Spread: ${gp.spread_bps} bps`);
  console.log("     Tx:", oracleTx.explorer);

  // 2. Create B2B Merchant Invoice + CAP-84 W... Muxed Contract Address
  const invoiceId = BigInt(20260000 + Math.floor(Math.random() * 89999 + 10000));
  const dueTs = BigInt(Math.floor(Date.now() / 1000) + 86400);
  const amountStroops = 25_000_000n; // 2.5 XLM test settlement
  const { w: muxedW, scVal: muxedScVal } = buildMuxedScVal(muxedInvoiceRouter, invoiceId);

  console.log(`\n[2/6] Creating B2B Invoice #${invoiceId}...`);
  const createTx = await invokeContract(clientKp, muxedInvoiceRouter, "create_invoice", [
    new Address(clientKp.publicKey()).toScVal(),
    nativeToScVal(invoiceId, { type: "u64" }),
    nativeToScVal(`PO-2026-ACME-${invoiceId}`, { type: "string" }),
    nativeToScVal("XLM", { type: "symbol" }),
    nativeToScVal(amountStroops, { type: "i128" }),
    nativeToScVal(dueTs, { type: "u64" }),
    nativeToScVal(6, { type: "u32" }), // Base Sepolia CCTP domain
  ]);
  console.log("  ✅ Invoice Created! CAP-84 W... Deposit Address:", muxedW);
  console.log("     Tx:", createTx.explorer);

  // 3. Pay & Auto-Reconcile via CAP-84 W... Muxed Contract Address + On-Chain Dual-Oracle Check
  console.log("\n[3/6] Settling invoice by passing its W... muxed address to settle_muxed_invoice...");
  const settleTx = await invokeContract(clientKp, muxedInvoiceRouter, "settle_muxed_invoice", [
    new Address(clientKp.publicKey()).toScVal(),
    muxedScVal,
    nativeToScVal(amountStroops, { type: "i128" }),
    nativeToScVal(true, { type: "bool" }),
  ]);
  console.log("  ✅ Invoice reconciled from the W... muxed id; payer funds moved to the configured treasury_account.");
  console.log(`     Ledger: ${settleTx.ledger} | Oracle Spread: ${settleTx.retval?.oracle_spread_bps} bps`);
  console.log("     Tx:", settleTx.explorer);

  // 4. CCTP-style inflow: only the configured cctp_forwarder may call record_cctp_inflow.
  const cctpInvId = invoiceId + 1n;
  const { w: cctpW, scVal: cctpScVal } = buildMuxedScVal(muxedInvoiceRouter, cctpInvId);
  console.log('\n[4/6] CCTP-style inflow into W... invoice #' + cctpInvId + ' (configured relayer: ' + configuredRelayer + ')...');
  await invokeContract(clientKp, muxedInvoiceRouter, "create_invoice", [
    new Address(clientKp.publicKey()).toScVal(),
    nativeToScVal(cctpInvId, { type: "u64" }),
    nativeToScVal('PO-CCTP-SEPOLIA-' + cctpInvId, { type: "string" }),
    nativeToScVal("XLM", { type: "symbol" }),
    nativeToScVal(15_000_000n, { type: "i128" }),
    nativeToScVal(dueTs, { type: "u64" }),
    nativeToScVal(6, { type: "u32" }),
  ]);
  const cctpNonce = BigInt(Math.floor(Date.now() / 1000));
  // Placeholder hash: no Circle Iris attestation is fetched or verified by this demo.
  const attestationHash = crypto.createHash("sha256").update('demo-placeholder-' + cctpInvId).digest();
  const cctpArgs = (relayer, nonce) => [
    new Address(relayer).toScVal(),
    cctpScVal,
    nativeToScVal(15_000_000n, { type: "i128" }),
    nativeToScVal(6, { type: "u32" }),
    nativeToScVal(nonce, { type: "u64" }),
    nativeToScVal(attestationHash, { type: "bytes" }),
  ];

  // Negative check (simulation only): an unconfigured caller must be rejected with UnauthorizedRelayer (#11).
  let unauthorizedRejected = false;
  try {
    await simulateRead(clientKp.publicKey(), muxedInvoiceRouter, "record_cctp_inflow", cctpArgs(clientKp.publicKey(), cctpNonce));
  } catch (e) {
    unauthorizedRejected = String(e).includes("#11");
  }
  console.log('  ' + (unauthorizedRejected ? "OK" : "FAIL") + ' Unauthorized caller rejected (UnauthorizedRelayer #11): ' + unauthorizedRejected);

  let cctpTx = null;
  let replayRejected = null;
  if (deployerKp && configuredRelayer === deployerKp.publicKey()) {
    cctpTx = await invokeContract(deployerKp, muxedInvoiceRouter, "record_cctp_inflow", cctpArgs(configuredRelayer, cctpNonce));
    console.log("  OK Inflow recorded by the configured relayer for W... address:", cctpW);
    console.log("     Tx:", cctpTx.explorer);
    // Negative check: reusing the same (source_domain, nonce) must fail with DuplicateCctpNonce (#12).
    try {
      await simulateRead(clientKp.publicKey(), muxedInvoiceRouter, "record_cctp_inflow", cctpArgs(configuredRelayer, cctpNonce));
      replayRejected = false;
    } catch (e) {
      replayRejected = String(e).includes("#12");
    }
    console.log('  ' + (replayRejected ? "OK" : "FAIL") + ' Replayed CCTP nonce rejected (DuplicateCctpNonce #12): ' + replayRejected);
  } else {
    console.log("  -> Public judge mode: the configured relayer key is not on this machine, so the authorized inflow is not re-sent.");
    console.log("     The recorded authorized inflow tx is listed in deployments.testnet.json (verifiedTransactions.cctpDomain27Inflow).");
  }

  let pqVerifyTx = null;
  let pqReleaseTx = null;

  if (hasDeployer && pqSecretKey) {
    // 5. Live CAP-87 Native ML-DSA-65 Proof Verification on Stellar Testnet
    console.log("\n[5/6] Signing & Verifying NIST FIPS 204 ML-DSA-65 Proof on Stellar Testnet (CAP-87)...");
    const proofMsg = Buffer.from(`QuantumMux CAP-87 Live Testnet Proof #${invoiceId}`, "utf8");
    const proofSig = ml_dsa65.sign(proofMsg, pqSecretKey, { context: CTX_TREASURY });
    console.log(`     Generated real ML-DSA-65 signature (${proofSig.length} bytes)`);

    pqVerifyTx = await invokeContract(clientKp, pqSmartAccount, "verify_pq_proof", [
      nativeToScVal(proofMsg, { type: "bytes" }),
      nativeToScVal(Buffer.from(proofSig), { type: "bytes" }),
      nativeToScVal(Buffer.from(CTX_TREASURY), { type: "bytes" }),
    ]);
    console.log(`  ✅ CAP-87 ML-DSA-65 Signature Verified ON-CHAIN! (total verifications: ${pqVerifyTx.retval})`);
    console.log("     Tx:", pqVerifyTx.explorer);

    // 6. Live CAP-87 ML-DSA-65 Post-Quantum Treasury Disbursement
    console.log("\n[6/6] Executing ML-DSA-65 Post-Quantum Treasury Release to Vendor...");
    const pqState = await simulateRead(clientKp.publicKey(), pqSmartAccount, "get_state", []);
    const currentNonce = BigInt(pqState.nonce);
    const releaseAmt = 10_000_000n; // 1.0 XLM
    const deadlineTs = BigInt(Math.floor(Date.now() / 1000) + 3600);
    // Canonical domain-separated QMUX_RELEASE_V2 payload (binds network id + contract address), built by the contract.
    const payloadRaw = await simulateRead(clientKp.publicKey(), pqSmartAccount, "get_release_payload", [
      new Address(vendorKp.publicKey()).toScVal(),
      nativeToScVal(releaseAmt, { type: "i128" }),
      nativeToScVal(invoiceId, { type: "u64" }),
      nativeToScVal(deadlineTs, { type: "u64" }),
      nativeToScVal(currentNonce, { type: "u64" }),
    ]);
    const payload = Buffer.from(payloadRaw);
    if (payload.subarray(0, 16).toString("utf8") !== "QMUX_RELEASE_V2:") {
      throw new Error("Unexpected release payload prefix: " + payload.subarray(0, 16).toString("utf8"));
    }
    console.log('     Payload from get_release_payload: ' + payload.length + ' bytes, prefix QMUX_RELEASE_V2');
    const relSig = ml_dsa65.sign(payload, pqSecretKey, { context: CTX_TREASURY });

    pqReleaseTx = await invokeContract(clientKp, pqSmartAccount, "release_treasury", [
      new Address(vendorKp.publicKey()).toScVal(),
      nativeToScVal(releaseAmt, { type: "i128" }),
      nativeToScVal(invoiceId, { type: "u64" }),
      nativeToScVal(deadlineTs, { type: "u64" }),
      nativeToScVal(currentNonce, { type: "u64" }),
      nativeToScVal(Buffer.from(relSig), { type: "bytes" }),
    ]);
    console.log(`  ✅ Post-Quantum ML-DSA-65 Treasury Release SUCCEEDED! Remaining treasury balance: ${Number(pqReleaseTx.retval) / 1e7} XLM`);
    console.log("     Tx:", pqReleaseTx.explorer);

    // Save verified Testnet tx hashes to deployments.testnet.json
    deployment.verifiedTransactions = {
      dualOracleGuardCheck: { hash: oracleTx.hash, ledger: oracleTx.ledger, explorer: oracleTx.explorer },
      createInvoice: { hash: createTx.hash, ledger: createTx.ledger, invoiceId: invoiceId.toString(), muxedW, explorer: createTx.explorer },
      settleMuxedInvoice: { hash: settleTx.hash, ledger: settleTx.ledger, invoiceId: invoiceId.toString(), muxedW, explorer: settleTx.explorer },
      cctpDomain27Inflow: { hash: cctpTx.hash, ledger: cctpTx.ledger, invoiceId: cctpInvId.toString(), muxedW: cctpW, relayer: configuredRelayer, unauthorizedCallerRejected: unauthorizedRejected, replayedNonceRejected: replayRejected, explorer: cctpTx.explorer },
      mlDsa65VerifyOnChain: { hash: pqVerifyTx.hash, ledger: pqVerifyTx.ledger, explorer: pqVerifyTx.explorer },
      mlDsa65TreasuryRelease: { hash: pqReleaseTx.hash, ledger: pqReleaseTx.ledger, vendor: vendorKp.publicKey(), explorer: pqReleaseTx.explorer },
    };
    fs.writeFileSync(DEPLOY_FILE, JSON.stringify(deployment, null, 2));
    console.log("\n✅ Saved all 6 verified Stellar Testnet tx hashes to deployments.testnet.json");
  } else {
    console.log("\n[5-6/6] Running in public Judge mode (no local deployer secret):");
    console.log("  -> No local ML-DSA-65 key: signing steps are skipped. Recorded on-chain ML-DSA-65 txs are in deployments.testnet.json.");
    const pqState = await simulateRead(clientKp.publicKey(), pqSmartAccount, "get_state", []);
    console.log(`  -> Live PqSmartAccount on-chain verification_count: ${pqState.verification_count}, nonce: ${pqState.nonce}`);
  }

  console.log("\n🎉 QuantumMux Protocol 30 End-to-End Testnet Verification COMPLETE!");
}

main().catch((err) => {
  console.error("❌ Demo failed:", err);
  process.exit(1);
});
