import React from "react";
import Link from "next/link";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <Navbar />
      <main id="main-content" className="flex-1 pt-24 pb-20 px-4">
        <article className="mx-auto max-w-2xl flex flex-col gap-6">
          <Link href="/" className="btn-secondary w-fit">
            <ArrowLeft size={16} weight="bold" aria-hidden="true" />
            <span>Back to overview</span>
          </Link>
          <h1 className="heading-3 text-white">Privacy policy</h1>
          <p className="body-6 text-[#9B9B9B]">Last updated December 23, 2026</p>
          <div className="p-6 rounded-2xl bg-[#181818] border border-[#313131] flex flex-col gap-4">
            <h2 className="title-2 text-white">Zero custody and zero private key storage</h2>
            <p className="body-6 text-[#9B9B9B]">
              Vernier never collects, transmits, or stores wallet seed phrases or withdrawal keys. Mandate
              commitments, salts, and schedule seeds generated inside your browser remain in client memory
              until you explicitly choose to reveal them on chain for execution proof verification.
            </p>
            <h2 className="title-2 text-white">Public blockchain and market telemetry</h2>
            <p className="body-6 text-[#9B9B9B]">
              Transactions submitted to Elysium Testnet (Chain ID 99801) or Elysium Mainnet (Chain ID 99901)
              are permanently visible on public block explorers. Market liquidity checks query public
              HyperCore order books and CoinGecko market endpoints without attaching personal identifiers.
            </p>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
}
