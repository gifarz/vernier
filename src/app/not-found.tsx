import React from "react";
import Link from "next/link";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";

export default function NotFound() {
  return (
    <main id="main-content" className="min-h-screen bg-[#05070a] flex items-center justify-center px-4 py-20">
      <div className="max-w-md w-full p-8 rounded-2xl bg-[#0c1017] border border-[#1e2636] flex flex-col gap-6">
        <span className="inline-flex w-fit py-1 px-3 rounded-full bg-[#111722] border border-[#243047] text-[#60a5fa] caption-3 font-mono">
          404
        </span>
        <div className="flex flex-col gap-2">
          <h1 className="heading-4 text-white">Route not found on Vernier</h1>
          <p className="body-6 text-[#8e96a4]">
            The execution receipt or page you requested does not exist. Return to the overview or launch the
            live execution desk.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/" className="btn-primary">
            <ArrowLeft size={16} weight="bold" aria-hidden="true" />
            <span>Back to overview</span>
          </Link>
          <Link href="/desk" className="btn-secondary">
            <span>Open desk</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
