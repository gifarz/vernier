import React from "react";
import Link from "next/link";

export function Footer() {
  return (
    <footer className="py-12 px-4 bg-[#080b10] border-t border-[#1e2636]">
      <div className="mx-auto max-w-7xl flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#2563eb] text-white caption-3 font-mono font-bold">
              V
            </span>
            <span className="caption-3 font-mono tracking-[0.14em] text-white uppercase">
              Vernier Protocol
            </span>
          </div>
          <p className="caption-2 text-[#8e96a4] max-w-md">
            Depth calibrated iceberg execution for HyperCore accounts on Elysium L2. Custody remains inside
            your own HyperCore account at all times.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <Link
            href="/"
            className="caption-4 font-mono tracking-wider text-[#8e96a4] hover:text-white transition-colors duration-300 ease-vernier uppercase"
          >
            Overview
          </Link>
          <Link
            href="/desk"
            className="caption-4 font-mono tracking-wider text-[#8e96a4] hover:text-white transition-colors duration-300 ease-vernier uppercase"
          >
            Desk
          </Link>
          <Link
            href="/desk?tour=1"
            className="caption-4 font-mono tracking-wider text-[#60a5fa] hover:text-white transition-colors duration-300 ease-vernier uppercase"
          >
            Guided Tour
          </Link>
          <Link
            href="/privacy"
            className="caption-4 font-mono tracking-wider text-[#8e96a4] hover:text-white transition-colors duration-300 ease-vernier uppercase"
          >
            Privacy
          </Link>
          <Link
            href="/terms"
            className="caption-4 font-mono tracking-wider text-[#8e96a4] hover:text-white transition-colors duration-300 ease-vernier uppercase"
          >
            Terms
          </Link>
        </div>
      </div>
    </footer>
  );
}
