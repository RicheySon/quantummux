# QuantumMux — Post-Quantum B2B Treasury & Cross-Chain Invoice Router

**Built for Stellar Hacks: Full Orbit (Protocol 30 "Bell")**

QuantumMux is a **2026-native B2B merchant/client invoice receivables router and post-quantum corporate smart treasury** on Stellar Soroban. It fuses **Protocol 30 ("Bell") CAP-87 native ML-DSA-65 post-quantum signature verification**, **CAP-84 `W...` Muxed Contract Addresses**, a **Dual SEP-40 Oracle Price Guard** (Reflector Testnet + secondary feed), and **Circle CCTP Domain 27** cross-chain USDC settlement into a single, verifiable institutional workflow.

> **Live Dashboard:** [https://quantummux-pi.vercel.app](https://quantummux-pi.vercel.app)  
> **Network:** Stellar Testnet (`Protocol 30 "Bell"`, `soroban-sdk = 30.0.0`, `@stellar/stellar-sdk = 17.5.0`, `stellar-cli = 30.0.1`)

---

## Why QuantumMux?

1. **Zero Per-Invoice Contract Rent (CAP-84 `W...` Muxed Contract Addresses):**  
   Traditional EVM/smart-contract invoicing deploys a forwarder/escrow contract per client or invoice. QuantumMux deploys **one** `MuxedInvoiceRouter` (`C...`) contract and deterministically encodes unlimited 64-bit B2B invoice IDs into **`W...` muxed contract addresses**. Incoming settlements extract the invoice ID via `MuxedAddress::id()`, auto-reconcile on-chain, and sweep funds directly into the corporate treasury.
2. **Quantum-Safe Corporate Treasury (CAP-87 Native ML-DSA-65 / NIST FIPS 204):**  
   `PqSmartAccount` implements Soroban's `CustomAccountInterface::__check_auth` and direct treasury disbursements verified natively by Protocol 30's `env.crypto().ml_dsa_65_verify()` (1,952-byte public key, 3,309-byte signature, domain-separated context `QUANTUMMUX_V1`, anti-replay nonces, and PQ-signed key rotation) — zero ECDSA/Ed25519 dependency for treasury releases.
3. **Dual SEP-40 Oracle Deviation & Staleness Guard:**  
   `OraclePriceGuard` queries **two independent SEP-40 oracles** (live Reflector Testnet CEX/DEX `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` + a secondary SEP-40 feed), enforcing freshness and maximum basis-point spread (`150 bps`) with an admin circuit breaker before settling FX-sensitive receivables.
4. **Circle CCTP Domain 27 Cross-Chain USDC Routing:**  
   Foreign clients on Base/Ethereum Sepolia can settle B2B invoices in native USDC via Circle's `CctpForwarder` (Stellar Domain 27), forwarding directly to the invoice's `W...` strkey via hook data and reconciling via `record_cctp_inflow`.

---

## Architecture

```
  [Foreign Client (Base/ETH Sepolia)]           [Domestic Stellar B2B Client]
                 │                                            │
        Circle CCTP (Domain 27)                      Pay W... Muxed Address
         CctpForwarder Hook                                   │
                 └──────────────────────┬─────────────────────┘
                                        ▼
                       ┌────────────────────────────────┐
                       │  MuxedInvoiceRouter (CAP-84)   │
                       │  Single C... → Unlimited W...  │
                       └───────┬────────────────┬───────┘
                               │                │
                check_price()  ▼                ▼  token::transfer()
               ┌──────────────────────┐  ┌──────────────────────────────┐
               │   OraclePriceGuard   │  │   PqSmartAccount (CAP-87)    │
               │ Reflector + Secondary│  │ Native ML-DSA-65 (FIPS 204)  │
               │ Spread & Freshness   │  │ Treasury Release & Rotation  │
               └──────────────────────┘  └──────────────┬───────────────┘
                                                        │ ML-DSA-65 Signed
                                                        ▼
                                             [Vendor / Treasury Payout]
```

---

## Verified Stellar Testnet Deployment (Protocol 30)

### Deployed Smart Contracts
| Contract | Purpose | Testnet Contract ID |
|---|---|---|
| **PqSmartAccount** | CAP-87 ML-DSA-65 Post-Quantum Smart Treasury | [`CDL3ODWESDJWRGT3ESW3OAYXUI2J4D22XTHYW7FLOHQSPTLRFSAM3OV7`](https://stellar.expert/explorer/testnet/contract/CDL3ODWESDJWRGT3ESW3OAYXUI2J4D22XTHYW7FLOHQSPTLRFSAM3OV7) |
| **MuxedInvoiceRouter** | CAP-84 `W...` Single-Contract B2B Invoice Router | [`CCVMPKRTXKNCHZPKL6GXROZDE3S2KUQ3DA2QHCZDV2Q7EUWYIANFYTA3`](https://stellar.expert/explorer/testnet/contract/CCVMPKRTXKNCHZPKL6GXROZDE3S2KUQ3DA2QHCZDV2Q7EUWYIANFYTA3) |
| **OraclePriceGuard** | Dual SEP-40 Freshness & Spread Circuit Breaker | [`CD54IJAQIC2NGMJTO3BCOUV5Z6WXO53RWF7FCNW4B7FCPUGV4DRLMQRP`](https://stellar.expert/explorer/testnet/contract/CD54IJAQIC2NGMJTO3BCOUV5Z6WXO53RWF7FCNW4B7FCPUGV4DRLMQRP) |
| **SecondaryOracle** | SEP-40 Secondary Price Feed (paired with Reflector) | [`CDWZ5RIBG3BMZM74TVIOQZAVQWWVVFIS7S5VRC7HHQC2MTUL5IRFDFYR`](https://stellar.expert/explorer/testnet/contract/CDWZ5RIBG3BMZM74TVIOQZAVQWWVVFIS7S5VRC7HHQC2MTUL5IRFDFYR) |
| **Reflector CEX/DEX (Live)** | Primary SEP-40 Oracle (Testnet) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |
| **Circle CCTP Forwarder** | Domain 27 Testnet Cross-Chain USDC Forwarder | `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` |

### Verified End-to-End Testnet Transactions
| Step | Verification | Testnet Transaction Hash |
|---|---|---|
| 1 | Dual-Oracle Guard Check (Reflector + Secondary, 10 bps spread) | [`031b46d53a74596e...`](https://stellar.expert/explorer/testnet/tx/031b46d53a74596ebbf722a81d292b0c0da4fea814b085b6fc52b17455b009d0) |
| 2 | Create B2B Invoice `#20329729` → `WCVMPKRTXKNCHZPK...` | [`4c9bbb9da6671e15...`](https://stellar.expert/explorer/testnet/tx/4c9bbb9da6671e15e34d90e8db2f4634bd28722ece194b5e22dbdd195ca30170) |
| 3 | Pay `W...` Muxed Address & Auto-Reconcile into PQ Treasury | [`6fb631ecc4a0803c...`](https://stellar.expert/explorer/testnet/tx/6fb631ecc4a0803cc781311a63fbaeba01cd3781ec1fc1732581c2f0e35e3736) |
| 4 | Circle CCTP Domain 27 Inflow into `W...` Invoice `#20329730` | [`b028fc3d508e407f...`](https://stellar.expert/explorer/testnet/tx/b028fc3d508e407fedf4a8bbac764793312d501dccf5de5e910946414a760e9d) |
| 5 | **CAP-87 Native ML-DSA-65 (3309B) On-Chain Proof Verification** | [`069385b01a74595b...`](https://stellar.expert/explorer/testnet/tx/069385b01a74595ba79f36599161d27b559531833b4f42efa6cc68f481160a9e) |
| 6 | **CAP-87 ML-DSA-65 Post-Quantum Treasury Disbursement** | [`74855dea86107320...`](https://stellar.expert/explorer/testnet/tx/74855dea861073208802e33cad4a2bce3a6301a9ceefe25997f643a147dd3d7d) |

---

## How to Run (One-Command Judge Verification)

### Prerequisites
- Rust `>= 1.84` with `wasm32v1-none` target & `stellar-cli 30.0.1`
- Node.js `>= 22.12`

### 1. Run All Soroban Smart Contract Tests (Includes Real ML-DSA-65 Signing & Tamper Rejection)
```bash
cargo test -- --nocapture
```

### 2. Run the 1-Command Live Stellar Testnet Verification Script
```bash
npm install
npm run demo:testnet
```
This automatically funds fresh ephemeral Testnet accounts via Friendbot and executes live on-chain Dual-Oracle checks, CAP-84 `W...` invoice creation & auto-reconciliation, and Circle CCTP Domain 27 hook settlement against the deployed Stellar Testnet contracts.

### 3. Run the Next.js Post-Quantum Treasury & Invoice Dashboard Locally
```bash
cd web && npm install && npm run dev
```
Open `http://localhost:3000` to derive deterministic `W...` invoice addresses, run live Testnet transactions from the browser Judge Sandbox, and test real NIST FIPS 204 ML-DSA-65 keygen, signing, and 1-bit tamper rejection directly in the browser.

---

## Honest Scope Disclosure
- **EVM Sepolia → Stellar CCTP Bridge Leg:** Initiating the source-chain USDC burn on Base/Ethereum Sepolia requires a funded Sepolia EVM wallet and waiting for Circle Iris attestation. QuantumMux integrates the real Circle CCTP Domain 27 Testnet contract addresses and executes the real Stellar-side `record_cctp_inflow` hook on Testnet against `W...` muxed invoice addresses.
- **Testnet Settlement Asset:** Live judge sandbox flows default to the native XLM Stellar Asset Contract (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) so any Friendbot-funded Testnet account can execute full end-to-end settlements immediately with zero trustline setup, while pricing is validated live against Reflector's `XLM/USD` and `USDC/USD` SEP-40 feeds.

---

## Contributors

- **Godrich Armah (Royale Alaka)** — [@RicheySon](https://github.com/RicheySon)
- **dcablorh** — [@dcablorh](https://github.com/dcablorh)
- **Richmond Andoh** — [@Richmond-Andoh](https://github.com/Richmond-Andoh)
