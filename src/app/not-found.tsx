import React from "react";
import Link from "next/link";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";

export default function NotFound() {
  return (
    <main id="main-content" className="min-h-screen bg-[#000000] flex items-center justify-center px-4 py-20">
      <div className="max-w-md w-full p-8 rounded-2xl bg-[#181818] border border-[#313131] flex flex-col gap-6">
        <span className="inline-flex w-fit py-1 px-3 rounded bg-[#272727] text-[#9B9B9B] caption-3 font-mono">
          404
        </span>
        <div className="flex flex-col gap-2">
          <h1 className="heading-4 text-white">Route not found on Vernier</h1>
          <p className="body-6 text-[#9B9B9B]">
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
            <span>Open execution desk</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
