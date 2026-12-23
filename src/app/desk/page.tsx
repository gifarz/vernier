import React, { Suspense } from "react";
import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { ExecutionDesk } from "@/components/ExecutionDesk";

export const metadata: Metadata = {
  title: "Execution Desk | Vernier on Elysium L2",
  description:
    "Live HyperCore WebSocket prices, TradingView candlestick charts, sealed iceberg mandates, 3 block anti spoofing rings, and guided interactive UI tour on Elysium L2."
};

export default function DeskPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#05070a] text-white">
      <Navbar />
      <main id="main-content" className="flex-1 py-6 px-5 sm:px-6 lg:px-10">
        <Suspense
          fallback={
            <div className="w-full h-[640px] rounded-2xl bg-[#0c1017] animate-pulse" />
          }
        >
          <ExecutionDesk />
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}
