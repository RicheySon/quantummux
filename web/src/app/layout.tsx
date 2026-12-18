import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "QuantumMux — Post-Quantum B2B Treasury & Muxed Invoice Router on Stellar",
  description:
    "Protocol 30 (Bell) CAP-87 ML-DSA-65 Post-Quantum Smart Treasury, CAP-84 W... Single-Contract B2B Invoice Router, Dual SEP-40 Oracle Guard, and Circle CCTP Domain 27 Settlement on Stellar.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased selection:bg-cyan-500/30 selection:text-cyan-200">
        {children}
      </body>
    </html>
  );
}
