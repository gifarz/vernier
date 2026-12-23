import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vernier | Sealed iceberg and depth calibrated execution for HyperCore",
  description:
    "Execute large HyperCore orders on Elysium L2 without leaking parent size or walking thin books. Real time EL1Read depth persistence, ElysiumCoreWriter non custodial trade agents, and CoinGecko cross venue safeguards.",
  openGraph: {
    title: "Vernier | Depth calibrated execution for HyperCore on Elysium",
    description:
      "Commit sealed execution mandates on Elysium L2 with 100 ms EL1Read anti spoofing guards, CoinGecko dislocation circuit breakers, and verifiable TCA receipts.",
    type: "website"
  }
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen bg-[#05070a] text-white antialiased selection:bg-[#2563eb] selection:text-white">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 btn-primary"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
