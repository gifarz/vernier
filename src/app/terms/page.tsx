import React from "react";
import Link from "next/link";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";

export default function TermsPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <Navbar />
      <main id="main-content" className="flex-1 pt-24 pb-20 px-4">
        <article className="mx-auto max-w-2xl flex flex-col gap-6">
          <Link href="/" className="btn-secondary w-fit">
            <ArrowLeft size={16} weight="bold" aria-hidden="true" />
            <span>Back to overview</span>
          </Link>
          <h1 className="heading-3 text-white">Terms of use</h1>
          <p className="body-6 text-[#9B9B9B]">Last updated December 23, 2026</p>
          <div className="p-6 rounded-2xl bg-[#181818] border border-[#313131] flex flex-col gap-4">
            <h2 className="title-2 text-white">Protocol execution model</h2>
            <p className="body-6 text-[#9B9B9B]">
              Vernier provides smart contract execution guardrails on Elysium L2 interacting with HyperCore
              through user authorized trade only agents. Users retain sole custody of all funds and margin
              inside their HyperCore account and may revoke agent authorization or cancel active mandates at
              any time.
            </p>
            <h2 className="title-2 text-white">Asynchronous settlement risks</h2>
            <p className="body-6 text-[#9B9B9B]">
              Reads through EL1Read are attested by the Elysium sequencer and writes through
              ElysiumCoreWriter settle asynchronously on HyperCore. Users remain responsible for configuring
              slippage caps, participation bounds, and cross venue dislocation thresholds appropriate for
              their treasury or trading policy.
            </p>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
}
