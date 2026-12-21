"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { RefreshCw, Plus } from "lucide-react";
import { Brand } from "./Brand";
import { useOctuol } from "./Provider";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/invoices", label: "Invoices" },
  { href: "/treasury", label: "Treasury" },
  { href: "/price-guard", label: "Price guard" },
  { href: "/inflow", label: "Inflow" },
];

export function SiteHeader() {
  const pathname = usePathname();
  const { status, loading, refresh } = useOctuol();

  return (
    <div className="head-wrap">
      <header className="site-head">
        <Link href="/" aria-label="Octuol home">
          <Brand />
        </Link>
        <nav className="head-nav overflow" aria-label="Primary">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="nav-pill"
              aria-current={pathname === item.href ? "page" : pathname.startsWith(item.href + "/") ? "location" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="head-right">
          <span className="status-pill">
            <span className="dot" />
            Testnet
            {status?.latestLedger ? (
              <>
                <span className="sep">·</span>
                <span>Ledger {status.latestLedger.sequence.toLocaleString()}</span>
              </>
            ) : null}
          </span>
          <button
            type="button"
            className="icon-pill"
            onClick={() => refresh(true)}
            disabled={loading}
            aria-label="Refresh network data"
          >
            <RefreshCw size={16} className={loading ? "spin" : ""} />
          </button>
          <Link href="/invoices/designer" className="btn btn-primary head-cta">
            <Plus aria-hidden="true" />
            Design an invoice
          </Link>
        </div>
      </header>
    </div>
  );
}
