import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vernier | Pre-window prototype for HyperCore execution on Elysium L2",
  description:
    "Pre-window prototype exploring sealed iceberg mandates, pluggable Elysium EL1Read and CoreWriter adapters, and CoinGecko cross venue safeguards. Interactive desk runs a local EVM sandbox with live Hyperliquid public feeds.",
  openGraph: {
    title: "Vernier | Verifiable delegated execution prototype for HyperCore",
    description:
      "Pre-window prototype with compiled Solidity 0.8.26 contracts, cumulative hard caps, engine-gated adapters, and local EVM sandbox prior to Elysium ArbOS activation.",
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
