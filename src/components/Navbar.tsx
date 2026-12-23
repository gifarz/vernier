"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, Compass } from "@phosphor-icons/react";

interface NavItem {
  label: string;
  href: string;
}

const NAV_ITEMS: NavItem[] = [
  { label: "OVERVIEW", href: "/" },
  { label: "ARCHITECTURE", href: "/#how-it-works" },
  { label: "PROOF", href: "/#proof" },
  { label: "FAQ", href: "/#faq" },
  { label: "DESK", href: "/desk" }
];

export function Navbar() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  return (
    <>
      <header className="sticky top-0 inset-x-0 z-40 w-full bg-[#05070a]/92 backdrop-blur-xl border-b border-[#1e2636]">
        <div className="w-full bg-[#1a1508] border-b border-[#f59e0b]/25 px-5 sm:px-6 lg:px-10 py-1.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-center">
          <span className="caption-5 font-mono text-[#fcd34d]">
            PRE-WINDOW SANDBOX — Not yet deployed on Elysium (ArbOS EL1Read upgrade pending)
          </span>
          <a
            href="https://github.com/gifarz/vernier#pre-window-prototype-disclosure-important"
            target="_blank"
            rel="noreferrer"
            className="caption-5 font-mono text-[#fde68a] underline underline-offset-2 hover:text-white"
          >
            Status &amp; RPC probe
          </a>
        </div>
        <nav
          aria-label="Primary navigation"
          className="w-full h-16 px-5 sm:px-6 lg:px-10 flex items-center justify-between gap-6"
        >
          {/* Left: Brand + Inline Nav Links */}
          <div className="flex items-center gap-6 lg:gap-8">
            <Link
              href="/"
              className="flex items-center gap-2.5 transition-opacity duration-300 ease-vernier hover:opacity-85 shrink-0"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#2563eb] text-white caption-3 font-mono font-bold shadow-[0_0_16px_-2px_rgba(37,99,235,0.75)]">
                V
              </span>
              <div className="flex flex-col leading-none">
                <span className="caption-3 font-semibold tracking-[0.14em] text-white">VERNIER</span>
                <span className="hidden sm:block text-[10px] font-mono tracking-[0.12em] text-[#64748b] mt-0.5">
                  ELYSIUM L2
                </span>
              </div>
            </Link>

            <div className="hidden md:flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const isActive =
                  item.href === "/desk" ? pathname === "/desk" : item.href === "/" ? pathname === "/" : false;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={`py-1.5 px-3 rounded-lg caption-4 font-mono tracking-[0.1em] transition-colors duration-300 ease-vernier ${
                      isActive
                        ? "bg-[#111b2e] text-[#60a5fa] border border-[#2563eb]/40"
                        : "text-[#8e96a4] hover:text-white hover:bg-[#111722]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Right: Status / CTA */}
          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            {pathname === "/desk" ? (
              <span className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-full bg-[#0f1d38] border border-[#2563eb]/50 caption-4 font-mono tracking-wider text-[#93c5fd]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#22c55e]" aria-hidden="true" />
                <span>LIVE DESK</span>
              </span>
            ) : (
              <>
                <Link href="/desk?tour=1" className="btn-secondary !py-1.5 !px-3.5 !text-xs font-mono tracking-wider">
                  <Compass size={14} weight="bold" aria-hidden="true" />
                  <span>TOUR</span>
                </Link>
                <Link href="/desk" className="btn-primary !py-1.5 !px-4 !text-xs font-mono tracking-wider">
                  <span>OPEN DESK</span>
                  <ArrowUpRight size={14} weight="bold" aria-hidden="true" />
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation-panel"
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
            className="md:hidden relative flex h-9 w-9 items-center justify-center rounded-lg bg-[#111722] border border-[#243047] text-white transition-transform duration-300 ease-vernier active:scale-95"
          >
            <span
              className={`absolute h-0.5 w-4 bg-white transition-transform duration-500 ease-vernier ${
                menuOpen ? "translate-y-0 rotate-45" : "-translate-y-1.5 rotate-0"
              }`}
            />
            <span
              className={`absolute h-0.5 w-4 bg-white transition-opacity duration-300 ease-vernier ${
                menuOpen ? "opacity-0" : "opacity-100"
              }`}
            />
            <span
              className={`absolute h-0.5 w-4 bg-white transition-transform duration-500 ease-vernier ${
                menuOpen ? "translate-y-0 -rotate-45" : "translate-y-1.5 rotate-0"
              }`}
            />
          </button>
        </nav>
      </header>

      {/* Full-height Mobile Drawer */}
      <div
        id="mobile-navigation-panel"
        aria-hidden={!menuOpen}
        className={`fixed inset-0 z-30 md:hidden bg-[#05070a]/95 backdrop-blur-xl transition-opacity duration-500 ease-vernier ${
          menuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="flex h-full flex-col justify-between pt-24 pb-10 px-6">
          <div className="flex flex-col gap-3">
            {NAV_ITEMS.map((item, index) => {
              const isActive =
                item.href === "/desk" ? pathname === "/desk" : item.href === "/" ? pathname === "/" : false;
              const delayMs = Math.min(index * 60, 340);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  aria-current={isActive ? "page" : undefined}
                  style={{ transitionDelay: menuOpen ? `${delayMs}ms` : "0ms" }}
                  className={`py-3 px-4 rounded-xl heading-5 font-mono tracking-wider transition-all duration-500 ease-vernier ${
                    menuOpen ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
                  } ${isActive ? "bg-[#111722] text-white border border-[#2b364d]" : "text-[#8e96a4] hover:text-white"}`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>

          <div
            style={{ transitionDelay: menuOpen ? "300ms" : "0ms" }}
            className={`flex flex-col gap-3 transition-all duration-500 ease-vernier ${
              menuOpen ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
            }`}
          >
            <Link
              href="/desk?tour=1"
              onClick={() => setMenuOpen(false)}
              className="btn-secondary w-full justify-center"
            >
              <Compass size={16} weight="bold" aria-hidden="true" />
              <span>START GUIDED TOUR</span>
            </Link>
            <Link
              href="/desk"
              onClick={() => setMenuOpen(false)}
              className="btn-primary w-full justify-center"
            >
              <span>OPEN DESK</span>
              <ArrowUpRight size={16} weight="bold" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
