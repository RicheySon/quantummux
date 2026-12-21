# Octuol: B2B invoice router with an ML-DSA-65 treasury on Stellar

Octuol is a B2B invoice receivables platform on Stellar, currently live on Testnet. A merchant creates an invoice on one Soroban router contract, and each invoice gets a deterministic CAP-84 `W...` muxed contract address derived from its 64-bit invoice ID. When a payer settles, the router reads the invoice ID out of that `W...` address, marks the invoice paid, and moves the payer's tokens to a configured treasury account. Treasury payouts are authorized by NIST FIPS 204 ML-DSA-65 signatures, checked on-chain with the Protocol 30 (CAP-87) `ml_dsa_65_verify` host function.

- Live app: https://quantummux-pi.vercel.app
- Network: Stellar Testnet, Protocol 30. Toolchain: `soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, `@stellar/stellar-sdk 17.5.0` (17.5.0 is the installed release; the Resources tab lists 17.4.0, and both carry the Protocol 30 XDR).

## What it does

1. **Invoice addresses (`MuxedInvoiceRouter`).** `create_invoice` stores an invoice under a `u64` ID. The invoice's `W...` address is the router contract ID plus that ID, computed off-chain by the client (`web/src/lib/stellar.ts`, `scripts/testnet-run.mjs`). No contract is deployed per invoice. `settle_muxed_invoice(payer, destination: MuxedAddress, amount, verify_oracle)` checks that `destination` belongs to the router, takes `destination.id()` as the invoice ID, rejects unknown, already-paid, underpaid or expired invoices, and transfers `amount` from the payer to `cfg.treasury_account`. The `W...` address is passed as a call argument; the token transfer itself goes to `cfg.treasury_account`.
2. **Treasury (`PqSmartAccount`).** `release_treasury` and `rotate_pq_key` verify an ML-DSA-65 signature over a payload built by the contract. The payload starts with `QMUX_RELEASE_V2:` or `QMUX_ROTATE_V2:` and includes the network ID, the contract address, and a nonce, so a signature cannot be replayed on another network, another deployment, or twice. `verify_pq_proof` verifies an arbitrary message with the stored key. The contract also implements `CustomAccountInterface::__check_auth` with ML-DSA-65 for account-level authorization.
3. **Price guard (`OraclePriceGuard`).** Reads `lastprice` and `decimals` from two SEP-40 contracts, normalizes decimals, rejects stale or future-dated prices, and rejects a spread above `max_spread_bps`. `settle_muxed_invoice` runs this check only when the caller passes `verify_oracle = true`.
4. **CCTP-style inflow (`record_cctp_inflow`).** Lets the configured `cctp_forwarder` address mark a `W...` invoice paid, with `(source_domain, cctp_nonce)` replay protection. See the scope section for what this does not do.

## Architecture

```
 payer                      configured relayer account
   |                                   |
   | settle_muxed_invoice(W... id)     | record_cctp_inflow(W... id)
   v                                   v
 +-------------------------------------------+      check_price (if verify_oracle)
 | MuxedInvoiceRouter                        | ---------------------------------> OraclePriceGuard
 | invoice id = MuxedAddress::id()           |                                     |            |
 +-------------------------------------------+                              Reflector    SecondaryOracle
   | token transfer from payer / relayer                                    (live)       (self-deployed)
   v
 configured treasury_account = PqSmartAccount
   |
   | release_treasury(.., ML-DSA-65 signature over QMUX_RELEASE_V2 payload)
   v
 vendor
```

## Stellar Testnet deployment (hardened contracts, commit 6ac9d4e)

| Contract | Role | Contract ID |
|---|---|---|
| PqSmartAccount | ML-DSA-65 verified releases and key rotation | [`CCQ52L42QNYQ5GKJBMUGEWWFBFWLFDH6ZL3KECL3I6JZBW6K3ZALZQRT`](https://stellar.expert/explorer/testnet/contract/CCQ52L42QNYQ5GKJBMUGEWWFBFWLFDH6ZL3KECL3I6JZBW6K3ZALZQRT) |
| MuxedInvoiceRouter | Invoice records keyed by `W...` muxed ID | [`CBEIAZEGJ64BYNVC4QD6RUARE37MXUG2CVRX7XXUVA44E65QIZLT4YP2`](https://stellar.expert/explorer/testnet/contract/CBEIAZEGJ64BYNVC4QD6RUARE37MXUG2CVRX7XXUVA44E65QIZLT4YP2) |
| OraclePriceGuard | Two-feed freshness and spread check | [`CAZRNHCS6PLVNBQ7KVUA5L36AVUQN34DMFSCSMRTZK2RNOU47MZVNPC4`](https://stellar.expert/explorer/testnet/contract/CAZRNHCS6PLVNBQ7KVUA5L36AVUQN34DMFSCSMRTZK2RNOU47MZVNPC4) |
| SecondaryOracle | Self-deployed SEP-40 feed, prices set by its admin | [`CDGVAFS5TA4PHNZCDOZZCKUWSE7L4QPQRBRFDT42OTAXI5IRDIFRCTSK`](https://stellar.expert/explorer/testnet/contract/CDGVAFS5TA4PHNZCDOZZCKUWSE7L4QPQRBRFDT42OTAXI5IRDIFRCTSK) |
| Reflector CEX/DEX | Live third-party SEP-40 oracle (primary feed) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |

On this deployment `MuxedInvoiceRouter.treasury_account` is the `PqSmartAccount` above. That is a deployment choice: the router accepts any address as `treasury_account` and does not check that it is a `PqSmartAccount`.

The router's configured `cctp_forwarder` is the operator relayer account `GCBINWEAXDMQOY2ECDXOHEZOFJIHELRYSPB4B4TYJR5NARFGMJT274HN`. Circle's CCTP Domain 27 testnet contract addresses are recorded in `deployments.testnet.json`.

### Transactions on the hardened contracts

| Step | What it shows | Transaction |
|---|---|---|
| 1 | `OraclePriceGuard.check_price` for XLM (Reflector + SecondaryOracle) | [`ca77b707ac3a2cb7...`](https://stellar.expert/explorer/testnet/tx/ca77b707ac3a2cb76f30cf83d2e4ff7a27e3d221e3198fbf393ca13d668e4ddd) |
| 2 | `create_invoice` #20310630, `W...` address `WBEIAZEGJ64BYNVC4QD6RUARE37MXUG2CVRX7XXUVA44E65QIZLT4AAAAAAACNPKM3O6S` | [`98961bd38155318e...`](https://stellar.expert/explorer/testnet/tx/98961bd38155318e651149c05d0f751c03d543cfb7bf1283ac3e50ab5bea455c) |
| 3 | `settle_muxed_invoice` with the `W...` address, oracle check on | [`30218fc80ff209b1...`](https://stellar.expert/explorer/testnet/tx/30218fc80ff209b14f290053e82d6c07cda74d928adc5433523cc4ac2d1ac163) |
| 4 | `record_cctp_inflow` #20310631 by the configured relayer | [`ddd75ba61ea7e708...`](https://stellar.expert/explorer/testnet/tx/ddd75ba61ea7e7088518ade8c944c0b5e76488c79452bdfee9b9179447be6050) |
| 5 | `verify_pq_proof` with a real 3309-byte ML-DSA-65 signature | [`56e9685feb875194...`](https://stellar.expert/explorer/testnet/tx/56e9685feb875194dc052e164697e5f5ebc1c592bf1265f9c97a2e2c815bfe20) |
| 6 | `release_treasury` signed over the `QMUX_RELEASE_V2` payload | [`7ee6a562907cb17d...`](https://stellar.expert/explorer/testnet/tx/7ee6a562907cb17db352c0aea262016a15ea44a68e8ca6d442028834ed6b4309) |

In the same run, on-chain checks confirmed that `record_cctp_inflow` rejects a caller other than the configured relayer (`UnauthorizedRelayer`, #11) and rejects a reused `(source_domain, cctp_nonce)` (`DuplicateCctpNonce`, #12).

The first deployment (contracts `CDL3ODWE...`, `CCVMPKRT...`, `CD54IJAQ...`, `CDWZ5RIB...`) is superseded by the security fixes and is kept under `previousDeployment` in `deployments.testnet.json`.

## How to run

Requirements: Rust 1.84 or newer with the `wasm32v1-none` target, `stellar-cli 30.0.1`, Node.js 22.12 or newer.

```bash
cargo test            # 12 tests across the 4 contracts
npm install
npm run testnet:run   # live Testnet calls, see below
npm --prefix web install && npm --prefix web run dev
```

`npm run testnet:run` creates two fresh Friendbot-funded accounts and sends real transactions for steps 1 to 3. Step 4 (the authorized relayer inflow) and steps 5 and 6 (ML-DSA-65 signing) need the project keys in `.testnet-deployer.json`, which is not in the repository. Without that file the script still runs: it checks that an unauthorized caller is rejected for step 4, prints the recorded hashes for steps 4 to 6, and reads the treasury state. The dashboard runs steps 1 to 3 live from the browser; its CCTP tab verifies the unauthorized-caller rejection on Testnet.

## Scope, trust boundaries and limitations

- **Classic keys at setup.** Deploying the contracts and calling `init` on each one is authorized by an ordinary Stellar account (`admin.require_auth()`, Ed25519). After `init`, releases and key rotations on `PqSmartAccount` are authorized only by ML-DSA-65 signatures. The admin account is not used again by `PqSmartAccount`, but it remains the admin of the router, the price guard and the secondary oracle.
- **`high_value_threshold` is not enforced yet.** It is saved in `TreasuryState` and not read by release logic.
- **`__check_auth` is not covered by tests yet.** See item 2 above.
- **Secondary oracle is operator-run.** `SecondaryOracle` is this project's own SEP-40 contract. Its admin sets prices with `set_price`; on this deployment they track the Reflector price within a few basis points. Because it is operated by the same team, the two-feed check currently detects divergence from a feed we run ourselves; an independent third-party feed is the next step. The guard's `max_staleness_secs` on this deployment is 1,209,600 (14 days) so the check keeps passing while the secondary feed is refreshed on a slower cadence.
- **Oracle check is optional per call.** The payer chooses `verify_oracle`. The browser sandbox passes `false`.
- **CCTP relay path.** Circle's `CctpForwarder` and Iris attestation are not wired in on this deployment yet: no Sepolia burn and no Circle Iris attestation fetch. `record_cctp_inflow` trusts the configured relayer: it checks that the caller is `cfg.cctp_forwarder`, requires that caller's auth, and moves tokens from that caller to the treasury. The `attestation_hash` argument is written to an event and not verified.
- **Settlement asset.** Testnet flows use the native XLM Stellar Asset Contract (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) so Friendbot-funded accounts can settle without trustlines. Invoices carry an asset symbol (`XLM` or `USDC`) that selects the oracle feed; it does not change the token transferred.
- **Timestamps are ledger seconds.** Contracts use `env.ledger().timestamp()`. CAP-88 millisecond close times are not read by the contracts.
- **Network.** Deployed on Stellar Testnet today; mainnet deployment is not live.

## License

MIT. See `LICENSE`.

## Contributors

- **Godrich Armah (Royale Alaka)**: [@RicheySon](https://github.com/RicheySon)
- **dcablorh**: [@dcablorh](https://github.com/dcablorh)
- **Richmond Andoh**: [@Richmond-Andoh](https://github.com/Richmond-Andoh)
