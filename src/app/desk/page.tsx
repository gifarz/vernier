import React from "react";
import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { ExecutionDesk } from "@/components/ExecutionDesk";

export const metadata: Metadata = {
  title: "Execution Desk | Vernier on Elysium L2",
  description:
    "Create sealed iceberg mandates, test 100 ms EL1Read anti spoofing depth rings, verify EIP 712 CoinGecko cross venue safeguards, and inspect cryptographic TCA execution proofs."
};

export default function DeskPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#000000] text-white">
      <Navbar />
      <main id="main-content" className="flex-1 pt-24 pb-20 px-4">
        <ExecutionDesk />
      </main>
      <Footer />
    </div>
  );
}
