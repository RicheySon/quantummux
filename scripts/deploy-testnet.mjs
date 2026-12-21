#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Keypair, Asset, Networks, StrKey } from "@stellar/stellar-sdk";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const SECRET_FILE = path.join(ROOT, ".testnet-deployer.json");
const DEPLOY_FILE = path.join(ROOT, "deployments.testnet.json");

const REFLECTOR_CEX_TESTNET = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const REFLECTOR_FX_TESTNET = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const CCTP_TOKEN_MESSENGER_TESTNET = "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP";
const CCTP_MESSAGE_TRANSMITTER_TESTNET = "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY";
const CCTP_FORWARDER_TESTNET = "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ";
const NATIVE_XLM_SAC = Asset.native().contractId(Networks.TESTNET);

function runStellar(args) {
  const out = execFileSync("stellar", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return out.trim();
}

async function fundFriendbot(pub) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${pub}`);
  if (!res.ok) {
    const txt = await res.text();
    if (!txt.includes("createAccountAlreadyExist")) {
      throw new Error(`Friendbot failed: ${res.status} ${txt}`);
    }
  }
}

const PREVIOUS = (() => {
  try {
    const p = JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8"));
    return { contracts: p.contracts, verifiedTransactions: p.verifiedTransactions, deployedAt: p.deployedAt };
  } catch {
    return null;
  }
})();

async function main() {
  console.log("=== Octuol Stellar Testnet Deployment (Protocol 30 Bell) ===");

  let secrets;
  if (fs.existsSync(SECRET_FILE)) {
    secrets = JSON.parse(fs.readFileSync(SECRET_FILE, "utf8"));
  } else {
    const kp = Keypair.random();
    const pqSeed = crypto.randomBytes(32);
    const pq = ml_dsa65.keygen(pqSeed);
    secrets = {
      deployerPublic: kp.publicKey(),
      deployerSecret: kp.secret(),
      pqSeedHex: Buffer.from(pqSeed).toString("hex"),
      pqPublicKeyHex: Buffer.from(pq.publicKey).toString("hex"),
    };
    fs.writeFileSync(SECRET_FILE, JSON.stringify(secrets, null, 2));
  }

  console.log("Deployer:", secrets.deployerPublic);
  await fundFriendbot(secrets.deployerPublic);
  console.log("Deployer funded via Friendbot.");

  const pqPkBytes = Buffer.from(secrets.pqPublicKeyHex, "hex");
  const pqKeyHashHex = crypto.createHash("sha256").update(pqPkBytes).digest("hex");
  console.log("ML-DSA-65 Public Key:", pqPkBytes.length, "bytes | SHA-256:", pqKeyHashHex.slice(0, 16) + "...");

  // 1. Deploy all 4 WASMs
  const deployWasm = (name, wasmPath) => {
    console.log(`Deploying ${name}...`);
    const id = runStellar([
      "contract", "deploy",
      "--wasm", wasmPath,
      "--source-account", secrets.deployerSecret,
      "--network", "testnet",
    ]);
    console.log(`  -> ${name}: ${id}`);
    return id;
  };

  const secondaryOracleId = deployWasm("SecondaryOracle", "target/wasm32v1-none/release/secondary_oracle.wasm");
  const oracleGuardId = deployWasm("OraclePriceGuard", "target/wasm32v1-none/release/oracle_price_guard.wasm");
  const pqAccountId = deployWasm("PqSmartAccount", "target/wasm32v1-none/release/pq_smart_account.wasm");
  const routerId = deployWasm("MuxedInvoiceRouter", "target/wasm32v1-none/release/muxed_invoice_router.wasm");

  // 2. Query live Reflector Testnet prices for XLM & USDC
  const queryReflector = (sym) => {
    const raw = runStellar([
      "contract", "invoke",
      "--id", REFLECTOR_CEX_TESTNET,
      "--network", "testnet",
      "--source-account", secrets.deployerPublic,
      "--", "lastprice", "--asset", JSON.stringify({ Other: sym }),
    ]);
    return JSON.parse(raw);
  };

  const reflXlm = queryReflector("XLM");
  const reflUsdc = queryReflector("USDC");
  console.log("Live Reflector Testnet XLM:", reflXlm);
  console.log("Live Reflector Testnet USDC:", reflUsdc);

  // 3. Initialize SecondaryOracle & sync prices (+3 bps realistic secondary feed spread)
  console.log("Initializing SecondaryOracle...");
  runStellar([
    "contract", "invoke", "--id", secondaryOracleId, "--network", "testnet",
    "--source-account", secrets.deployerSecret, "--send=yes", "--",
    "init", "--admin", secrets.deployerPublic, "--decimals", "14",
  ]);
  const xlmSecondary = (BigInt(reflXlm.price) * 10003n) / 10000n;
  const usdcSecondary = (BigInt(reflUsdc.price) * 10002n) / 10000n;
  runStellar([
    "contract", "invoke", "--id", secondaryOracleId, "--network", "testnet",
    "--source-account", secrets.deployerSecret, "--send=yes", "--",
    "set_price", "--symbol", "XLM", "--price", xlmSecondary.toString(), "--timestamp", "0",
  ]);
  runStellar([
    "contract", "invoke", "--id", secondaryOracleId, "--network", "testnet",
    "--source-account", secrets.deployerSecret, "--send=yes", "--",
    "set_price", "--symbol", "USDC", "--price", usdcSecondary.toString(), "--timestamp", "0",
  ]);

  // 4. Initialize OraclePriceGuard (Reflector Testnet Primary + SecondaryOracle)
  console.log("Initializing OraclePriceGuard...");
  runStellar([
    "contract", "invoke", "--id", oracleGuardId, "--network", "testnet",
    "--source-account", secrets.deployerSecret, "--send=yes", "--",
    "init",
    "--admin", secrets.deployerPublic,
    "--primary_oracle", REFLECTOR_CEX_TESTNET,
    "--secondary_oracle", secondaryOracleId,
    "--max_staleness_secs", "7200",
    "--max_spread_bps", "150",
  ]);

  // 5. Initialize PqSmartAccount (CAP-87 ML-DSA-65)
  console.log("Initializing PqSmartAccount...");
  runStellar([
    "contract", "invoke", "--id", pqAccountId, "--network", "testnet",
    "--source-account", secrets.deployerSecret, "--send=yes", "--",
    "init",
    "--admin", secrets.deployerPublic,
    "--pq_public_key", secrets.pqPublicKeyHex,
    "--high_value_threshold", "50000000",
    "--token", NATIVE_XLM_SAC,
  ]);

  // 6. Initialize MuxedInvoiceRouter (CAP-84 W...)
  console.log("Initializing MuxedInvoiceRouter...");
  runStellar([
    "contract", "invoke", "--id", routerId, "--network", "testnet",
    "--source-account", secrets.deployerSecret, "--send=yes", "--",
    "init",
    "--admin", secrets.deployerPublic,
    "--treasury_account", pqAccountId,
    "--oracle_guard", oracleGuardId,
    "--token", NATIVE_XLM_SAC,
    // Testnet deployment: the configured CCTP relayer is the operator relayer account.
    // Circle's real CctpForwarder contract is not wired to call this router.
    "--cctp_forwarder", secrets.deployerPublic,
  ]);

  // Generate sample W... muxed invoice address
  const rawC = StrKey.decodeContract(routerId);
  const idBuf = Buffer.alloc(8);
  idBuf.writeBigUInt64BE(20260001n);
  const sampleMuxedW = StrKey.encodeMuxedContract(Buffer.concat([rawC, idBuf]));

  const deployment = {
    network: "testnet",
    protocol: "Protocol 30 (Bell)",
    deployedAt: new Date().toISOString(),
    deployerPublic: secrets.deployerPublic,
    pqAlgorithm: "ML-DSA-65 (NIST FIPS 204 Level 3)",
    pqKeyHashHex,
    pqPublicKeyHex: secrets.pqPublicKeyHex,
    contracts: {
      pqSmartAccount: pqAccountId,
      muxedInvoiceRouter: routerId,
      oraclePriceGuard: oracleGuardId,
      secondaryOracle: secondaryOracleId,
      nativeXlmSac: NATIVE_XLM_SAC,
      reflectorCexOracle: REFLECTOR_CEX_TESTNET,
      reflectorFxOracle: REFLECTOR_FX_TESTNET,
      cctpTokenMessengerMinter: CCTP_TOKEN_MESSENGER_TESTNET,
      cctpMessageTransmitter: CCTP_MESSAGE_TRANSMITTER_TESTNET,
      cctpForwarder: CCTP_FORWARDER_TESTNET,
      configuredCctpRelayer: secrets.deployerPublic,
    },
    configuredCctpRelayerNote:
      "record_cctp_inflow only accepts the configured cctp_forwarder. On this Testnet deployment that address is the operator relayer account; Circle's CctpForwarder (cctpForwarder) is recorded for reference and is not wired in on this deployment yet.",
    deploymentGeneration: "hardened-6ac9d4e",
    previousDeployment: PREVIOUS,
    sampleMuxedInvoiceW: sampleMuxedW,
    verifiedTransactions: {},
  };

  fs.writeFileSync(DEPLOY_FILE, JSON.stringify(deployment, null, 2));
  console.log("\n✅ Deployment complete! Saved to deployments.testnet.json");
  console.log(JSON.stringify(deployment.contracts, null, 2));
  console.log("Sample CAP-84 W... Invoice Address (#20260001):", sampleMuxedW);
}

main().catch((err) => {
  console.error("Deployment failed:", err);
  process.exit(1);
});
