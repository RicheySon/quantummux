# AGENTS.md — QuantumMux Judge & Developer Guide

## Quick Verification Commands
- **Rust contract unit & integration tests (CAP-87 ML-DSA-65, CAP-84 W..., Dual SEP-40 Oracle, CCTP):**
  ```bash
  cargo test -- --nocapture
  ```
- **Build optimized Protocol 30 WASM binaries:**
  ```bash
  stellar contract build
  ```
- **Run 1-command live Stellar Testnet verification (no secrets required):**
  ```bash
  npm install && npm run demo:testnet
  ```
- **Build Next.js web dashboard:**
  ```bash
  npm --prefix web install && npm --prefix web run build
  ```

## Repository Map
- `contracts/pq-smart-account/` — `PqSmartAccount` implementing `CustomAccountInterface::__check_auth` + `env.crypto().ml_dsa_65_verify()` treasury release & key rotation.
- `contracts/muxed-invoice-router/` — `MuxedInvoiceRouter` using `soroban_sdk::MuxedAddress` (`W...`) for zero-rent B2B invoice auto-reconciliation and CCTP Domain 27 inflows.
- `contracts/oracle-price-guard/` — `OraclePriceGuard` calling two SEP-40 oracles (`lastprice`) with freshness & bps spread circuit breakers.
- `contracts/secondary-oracle/` — SEP-40 secondary feed paired with live Reflector Testnet.
- `scripts/deploy-testnet.mjs` — Full Testnet deployment & initialization script.
- `scripts/demo-testnet.mjs` — 1-command live Testnet judge testbed.
- `web/` — Next.js 15 + React 19 + Tailwind CSS v4 dashboard with live Testnet RPC reads, Judge Sandbox API routes, and browser-side FIPS 204 ML-DSA-65 signer.
- `deployments.testnet.json` — Canonical registry of deployed Testnet Contract IDs and verified Transaction Hashes.
