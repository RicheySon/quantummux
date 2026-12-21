"use client";

import { ChartNoAxesCombined } from "lucide-react";
import Link from "next/link";

import { Activity, Check } from "lucide-react";
import deployments from "@/lib/deployments.json";
import { useOctuol } from "@/components/octuol/Provider";
import { ResultBanner } from "@/components/octuol/ResultBanner";
import { formatPrice14, short } from "@/components/octuol/types";

export default function PriceGuardPage() {
  const { status, sandboxBusy, runSandbox } = useOctuol();
  const c = deployments.contracts;
  const cfg = status?.oracleConfig;
  const feeds = [
    { sym: "XLM / USD", data: status?.reflectorPrices?.XLM },
    { sym: "USDC / USD", data: status?.reflectorPrices?.USDC },
    { sym: "EUR / USD", data: status?.reflectorPrices?.EUR },
  ];

  return (
    <main className="main">
      <div className="container">
        <header className="page-head product-head product-price-guard">
          <div className="product-intro">
            <h1>Price guard</h1>
            <p>See the price feeds, review the guard’s rules, and run a comparison.</p>
            <div className="product-actions">
              <a href="#price-feeds" className="btn btn-primary">View price feeds</a>
            </div>
          </div>
          <div className="product-emblem" aria-hidden="true">
            <ChartNoAxesCombined strokeWidth={1.4} />
          </div>
        </header>

        <ResultBanner />

        <div className="grid grid-12" style={{ marginTop: 20 }}>
          <section id="price-feeds" className="card span-6 stack fade-up">
            <div>
              <h2 className="card-title">Live feeds</h2>
              <p className="card-copy-sm" style={{ marginTop: 8 }}>
                The guard reads <span className="mono">lastprice</span> and{" "}
                <span className="mono">decimals</span> from Reflector Testnet and the secondary
                feed, normalises decimals, and rejects stale, future-dated or diverging prices.
              </p>
            </div>

            <div className="tiles">
              {feeds.map((f) => (
                <div key={f.sym} className="tile">
                  <span>{f.sym}</span>
                  <strong>
                    {status ? (
                      formatPrice14(f.data?.price)
                    ) : (
                      <span className="sk-line" style={{ width: 96 }} aria-label="Loading" />
                    )}
                  </strong>
                </div>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              disabled={sandboxBusy !== null}
              onClick={() => runSandbox("check_oracle")}
            >
              <Activity aria-hidden="true" />
              {sandboxBusy === "check_oracle"
                ? "Running price guard check…"
                : "Run price guard check on Testnet"}
            </button>

            <p className="card-copy-sm">
              Settlement runs this check when the caller passes{" "}
              <span className="mono">verify_oracle = true</span>.
            </p>
          </section>

          <section className="card-plain span-6 stack fade-up d1">
            <h2 className="card-title-sm">Guard configuration</h2>
            <dl className="kv">
              <div>
                <dt>Price guard contract</dt>
                <dd className="mono blue">{short(c.oraclePriceGuard, 8, 8)}</dd>
              </div>
              <div>
                <dt>Primary feed · Reflector CEX/DEX</dt>
                <dd className="mono">{short(c.reflectorCexOracle, 8, 8)}</dd>
              </div>
              <div>
                <dt>Secondary feed · SEP-40</dt>
                <dd className="mono">{short(c.secondaryOracle, 8, 8)}</dd>
              </div>
              <div>
                <dt>Max staleness</dt>
                <dd className="mono">
                  {cfg ? (
                    `${cfg.max_staleness_secs} s`
                  ) : (
                    <span className="sk-line" style={{ width: 64 }} aria-label="Loading" />
                  )}
                </dd>
              </div>
              <div>
                <dt>Max spread</dt>
                <dd className="mono">
                  {cfg ? (
                    `${cfg.max_spread_bps} bps`
                  ) : (
                    <span className="sk-line" style={{ width: 64 }} aria-label="Loading" />
                  )}
                </dd>
              </div>
              <div>
                <dt>Breaker status</dt>
                <dd>
                  {cfg ? (
                    <span className={cfg.paused ? "tag" : "tag tag-blue"}>
                      {!cfg.paused && <Check aria-hidden="true" />}
                      {cfg.paused ? "Paused" : "Armed"}
                    </span>
                  ) : (
                    <span className="sk-line" style={{ width: 64 }} aria-label="Loading" />
                  )}
                </dd>
              </div>
            </dl>
            <p className="card-copy-sm">
              The secondary feed is operator-run and set a few basis points from Reflector, so the
              check currently confirms agreement with a feed we maintain; swapping in an
              independent provider is the next step.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
