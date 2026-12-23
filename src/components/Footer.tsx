import React from "react";
import Link from "next/link";

export function Footer() {
  return (
    <footer className="py-12 px-4 bg-[#181818]">
      <div className="mx-auto max-w-6xl flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-white text-black caption-3 font-mono">
              V
            </span>
            <span className="title-3 text-white">Vernier Protocol</span>
          </div>
          <p className="caption-2 text-[#9B9B9B] max-w-md">
            Depth calibrated iceberg execution for HyperCore accounts on Elysium L2. Custody remains in your
            own HyperCore account at all times.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <Link
            href="/"
            className="caption-1 text-[#9B9B9B] hover:text-white transition-colors duration-300 ease-vernier"
          >
            Overview
          </Link>
          <Link
            href="/desk"
            className="caption-1 text-[#9B9B9B] hover:text-white transition-colors duration-300 ease-vernier"
          >
            Execution desk
          </Link>
          <Link
            href="/privacy"
            className="caption-1 text-[#9B9B9B] hover:text-white transition-colors duration-300 ease-vernier"
          >
            Privacy policy
          </Link>
          <Link
            href="/terms"
            className="caption-1 text-[#9B9B9B] hover:text-white transition-colors duration-300 ease-vernier"
          >
            Terms of use
          </Link>
        </div>
      </div>
    </footer>
  );
}
