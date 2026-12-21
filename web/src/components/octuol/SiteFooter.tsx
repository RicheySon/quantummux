import Link from "next/link";
import { ArrowRight, ExternalLink } from "lucide-react";
import deployments from "@/lib/deployments.json";
import { Brand } from "./Brand";

const PRODUCT_LINKS = [
  { href: "/invoices", label: "Invoices" },
  { href: "/invoices/designer", label: "Invoice designer" },
  { href: "/treasury", label: "Treasury" },
  { href: "/price-guard", label: "Price guard" },
  { href: "/inflow", label: "Inflow & contracts" },
];

export function SiteFooter() {
  const c = deployments.contracts;
  return (
    <footer className="site-foot">
      <div className="cta-wrap">
        <section className="cta-band">
          <span className="eyebrow">Start settling</span>
          <h2>Make an invoice worth opening.</h2>
          <p>
            Design a polished invoice, or explore how an invoice settles on Stellar Testnet.
          </p>
          <div className="cta-actions">
            <Link href="/invoices/designer" className="btn btn-primary btn-lg">
              Design an invoice
              <ArrowRight aria-hidden="true" />
            </Link>
            <Link href="/treasury" className="btn btn-outline btn-lg">
              See the treasury
            </Link>
          </div>
        </section>
      </div>

      <div className="foot-inner">
        <div className="foot-brand">
          <Link href="/" aria-label="Octuol home"><Brand /></Link>
          <p>
            Business invoices with their own on-chain address, settled into a treasury that checks
            ML-DSA-65 signatures.
          </p>
          <span className="tag">
            <span className="dot" />
            Stellar Testnet · Protocol 30
          </span>
        </div>

        <div className="foot-cols">
          <div className="foot-col">
            <span className="list-label">Product</span>
            {PRODUCT_LINKS.map((l) => (
              <Link key={l.href} href={l.href}>
                {l.label}
              </Link>
            ))}
          </div>

          <div className="foot-col">
            <span className="list-label">Contracts</span>
            <a
              href={`https://stellar.expert/explorer/testnet/contract/${c.muxedInvoiceRouter}`}
              target="_blank"
              rel="noreferrer"
            >
              Invoice router <ExternalLink size={11} style={{ display: "inline", verticalAlign: "-1px" }} />
            </a>
            <a
              href={`https://stellar.expert/explorer/testnet/contract/${c.pqSmartAccount}`}
              target="_blank"
              rel="noreferrer"
            >
              Treasury account <ExternalLink size={11} style={{ display: "inline", verticalAlign: "-1px" }} />
            </a>
            <a
              href={`https://stellar.expert/explorer/testnet/contract/${c.oraclePriceGuard}`}
              target="_blank"
              rel="noreferrer"
            >
              Price guard <ExternalLink size={11} style={{ display: "inline", verticalAlign: "-1px" }} />
            </a>
          </div>

          <div className="foot-col">
            <span className="list-label">Resources</span>
            <a
              href="https://github.com/RicheySon/quantummux"
              target="_blank"
              rel="noreferrer"
            >
              Source on GitHub
            </a>
            <Link href="/inflow">Audit trail</Link>
            <a href="/brand/octuol-mark.svg" download>Download dark logo</a>
            <a href="/brand/octuol-mark-light.svg" download>Download light logo</a>
            <span>ML-DSA-65 · FIPS 204</span>
          </div>
        </div>
      </div>

      <div className="foot-bottom">
        <span>© {new Date().getFullYear()} Octuol. Built for thoughtful money movement.</span>
        <span>Runs on Stellar Testnet with test assets.</span>
      </div>
    </footer>
  );
}
