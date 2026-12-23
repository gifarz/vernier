import React, { Suspense } from "react";
import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { ExecutionDesk } from "@/components/ExecutionDesk";

export const metadata: Metadata = {
  title: "Execution Desk (Sandbox) | Vernier",
  description:
    "Pre-window sandbox desk with live Hyperliquid WebSocket charts, simulated EL1Read harness, sealed iceberg mandates with cumulative hard caps, and guided UI tour."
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
