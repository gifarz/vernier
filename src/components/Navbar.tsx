"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "@phosphor-icons/react";

interface NavItem {
  label: string;
  href: string;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Overview", href: "/" },
  { label: "Architecture", href: "/#how-it-works" },
  { label: "Proof", href: "/#proof" },
  { label: "FAQ", href: "/#faq" },
  { label: "Execution desk", href: "/desk" }
];

export function Navbar() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (menuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  return (
    <>
      <header className="fixed top-4 inset-x-0 z-40 flex justify-center px-4 pointer-events-none">
        <nav
          aria-label="Primary navigation"
          className="pointer-events-auto flex items-center justify-between gap-6 py-2 px-3 rounded-2xl bg-[#181818]/85 backdrop-blur-md border border-[#313131]"
        >
          <Link
            href="/"
            className="flex items-center gap-2 py-1 px-2 rounded-lg transition-opacity duration-300 ease-vernier hover:opacity-85"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-white text-black caption-3 font-mono">
              V
            </span>
            <span className="title-4 text-white">Vernier</span>
            <span className="hidden sm:inline-flex items-center py-0.5 px-2 rounded bg-[#272727] text-[#9B9B9B] caption-4 font-mono">
              Elysium L2
            </span>
          </Link>

          <div className="hidden md:flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const isActive =
                item.href === "/desk"
                  ? pathname === "/desk"
                  : item.href === "/"
                    ? pathname === "/"
                    : false;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`py-2 px-3 rounded-lg title-4 transition-colors duration-300 ease-vernier ${
                    isActive
                      ? "bg-[#272727] text-white"
                      : "text-[#9B9B9B] hover:text-white hover:bg-[#1F1F1F]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>

          <div className="hidden md:flex items-center">
            <Link href="/desk" className="btn-primary button-sm">
              <span>Open execution desk</span>
              <ArrowUpRight size={16} weight="bold" aria-hidden="true" />
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation-panel"
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
            className="md:hidden relative flex h-8 w-8 items-center justify-center rounded-lg bg-[#272727] text-white transition-transform duration-300 ease-vernier active:scale-95"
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

      {/* B7 Full height mobile menu with staggered link entrance moving up 24px (Spacing-300) stepped 60ms */}
      <div
        id="mobile-navigation-panel"
        aria-hidden={!menuOpen}
        className={`fixed inset-0 z-30 md:hidden bg-[#000000]/95 backdrop-blur-xl transition-opacity duration-500 ease-vernier ${
          menuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="flex h-full flex-col justify-between pt-24 pb-10 px-6">
          <div className="flex flex-col gap-4">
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
                  style={{
                    transitionDelay: menuOpen ? `${delayMs}ms` : "0ms"
                  }}
                  className={`py-3 px-4 rounded-xl heading-5 transition-all duration-500 ease-vernier ${
                    menuOpen ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
                  } ${isActive ? "bg-[#1F1F1F] text-white" : "text-[#9B9B9B] hover:text-white"}`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>

          <div
            style={{ transitionDelay: menuOpen ? "300ms" : "0ms" }}
            className={`transition-all duration-500 ease-vernier ${
              menuOpen ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
            }`}
          >
            <Link
              href="/desk"
              onClick={() => setMenuOpen(false)}
              className="btn-primary w-full justify-center"
            >
              <span>Open execution desk</span>
              <ArrowUpRight size={18} weight="bold" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
