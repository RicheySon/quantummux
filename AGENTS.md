# AGENTS.md: running and checking QuantumMux

## Commands

```bash
cargo test                                  # 12 contract tests
stellar contract build                      # wasm32v1-none release builds
npm install && npm run demo:testnet         # live Testnet run (see README "How to run")
npm --prefix web install && npm --prefix web run build
```

CI (`.github/workflows/ci.yml`) runs `cargo test` and `npm --prefix web run build`.

## Layout

- `contracts/pq-smart-account/`: ML-DSA-65 verification for `release_treasury`, `rotate_pq_key` and `verify_pq_proof`; `get_release_payload` / `get_rotate_payload` return the `QMUX_RELEASE_V2` / `QMUX_ROTATE_V2` bytes to sign; `__check_auth` is implemented but not exercised by tests.
- `contracts/muxed-invoice-router/`: invoices keyed by the `u64` ID inside a `W...` `MuxedAddress`; `record_cctp_inflow` restricted to the configured `cctp_forwarder` with nonce replay protection.
- `contracts/oracle-price-guard/`: compares two SEP-40 feeds (live Reflector and the self-deployed `SecondaryOracle`).
- `contracts/secondary-oracle/`: SEP-40 feed whose admin sets prices.
- `scripts/deploy-testnet.mjs`: deploys and initializes all four contracts (needs the local key file).
- `scripts/demo-testnet.mjs`: Testnet run described in the README.
- `web/`: Next.js dashboard and Testnet API routes.
- `deployments.testnet.json`: current contract IDs and transaction hashes, plus the superseded first deployment.

Do not commit `.testnet-deployer.json`.
