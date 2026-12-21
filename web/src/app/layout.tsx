import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { OctuolProvider } from "@/components/octuol/Provider";
import { SiteHeader } from "@/components/octuol/SiteHeader";
import { SiteFooter } from "@/components/octuol/SiteFooter";
import { ToastHost } from "@/components/octuol/ToastHost";

const outfit = localFont({
  src: "./fonts/outfit-latin.woff2",
  variable: "--font-outfit",
  weight: "400 700",
  display: "swap",
});

const caveat = localFont({
  src: "./fonts/caveat-latin.woff2",
  variable: "--font-caveat",
  weight: "500 700",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Octuol — Business invoices, settled on-chain",
  description:
    "Octuol gives every B2B invoice its own Stellar address and settles it into a treasury that checks ML-DSA-65 signatures on-chain. Live on Stellar Testnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${outfit.variable} ${caveat.variable}`}>
      <body>
        <OctuolProvider>
          <div className="shell">
            <SiteHeader />
            {children}
            <SiteFooter />
            <ToastHost />
          </div>
        </OctuolProvider>
      </body>
    </html>
  );
}
