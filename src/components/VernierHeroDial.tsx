"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle,
  Crosshair,
  ShieldCheck,
  X
} from "@phosphor-icons/react";
import { SUPPORTED_ASSETS } from "@/lib/chains";
import { fetchCoinGeckoRegime, fetchHyperCoreBook, type CoinGeckoRegimeFeed, type HyperCoreBookFeed } from "@/lib/market-data";
import { simulatePreTradeTca } from "@/lib/tca";
import { useLiveMarket } from "@/lib/useLiveMarket";

function fmtPx(px: number, dec: number): string {
  return px.toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec
  });
}

function fmtUsdCompact(usd: number): string {
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)}M`;
  if (usd >= 1e3) return `$${(usd / 1e3).toFixed(0)}K`;
  return `$${Math.round(usd)}`;
}

// 4 stations positioned around the upper visible arc of the dial (in degrees)
const STATION_ANGLES = [0, 90, 180, 270];

export function VernierHeroDial() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [livePreview, setLivePreview] = useState<{ book: HyperCoreBookFeed; regime: CoinGeckoRegimeFeed } | null>(null);

  const activeAsset = SUPPORTED_ASSETS[activeIndex];
  const { wsStatus, contexts, activeContext } = useLiveMarket(activeAsset.assetId, "5m");

  // Load book & CoinGecko cross-venue breakdown for the active dial asset
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(
          `/api/market?assetId=${activeAsset.assetId}&size=${activeAsset.defaultMandateSize}&isBuy=true&scenario=normal`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const json = await res.json();
          if (alive && json?.book && json?.regime) {
            setLivePreview({ book: json.book, regime: json.regime });
            return;
          }
        }
      } catch {
        // fallback below
      }
      const book = await fetchHyperCoreBook(activeAsset.assetId, "normal", true);
      const regime = await fetchCoinGeckoRegime(activeAsset.assetId, book);
      if (alive) setLivePreview({ book, regime });
    };
    load();
    return () => {
      alive = false;
    };
  }, [activeAsset.assetId, activeAsset.defaultMandateSize]);

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const tcaPreview = useMemo(() => {
    if (!livePreview) return null;
    // Keep book.midPrice anchored to its own ladder prices so real-time WS drift never skews simulated sweep impact
    return simulatePreTradeTca({
      book: livePreview.book,
      regime: livePreview.regime,
      isBuy: true,
      totalSize: activeAsset.defaultMandateSize,
      maxSlippageBps: 45,
      maxDepthParticipationBps: 2500,
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 28
    });
  }, [livePreview, activeAsset.defaultMandateSize]);

  const rotationDeg = -activeIndex * 90;

  const stepPrev = () => setActiveIndex((i) => (i + SUPPORTED_ASSETS.length - 1) % SUPPORTED_ASSETS.length);
  const stepNext = () => setActiveIndex((i) => (i + 1) % SUPPORTED_ASSETS.length);

  const livePrice = activeContext.midPrice > 0 ? activeContext.midPrice : activeAsset.fallbackMidUsd;
  const isUp = activeContext.change24hPct >= 0;

  return (
    <section className="aperture-stage relative pt-10 pb-14 md:pt-14 md:pb-16 px-5 sm:px-6 lg:px-10 overflow-hidden border-b border-[#1e2636]">
      <div className="mx-auto max-w-7xl relative">
        {/* Asymmetric Split Hero (Aperture-inspired layout) */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-6 items-center min-h-[540px]">
          {/* LEFT: Instrument Index, Display Title, Specs, Live Price, Blue Pill CTA */}
          <div className="md:col-span-5 flex flex-col gap-5 z-10">
            <div className="flex flex-wrap items-center gap-3">
              <span className="caption-3 font-mono tracking-[0.2em] text-[#8e96a4]">
                {activeAsset.indexLabel}
              </span>
              <span className="inline-flex items-center gap-1.5 py-0.5 px-2.5 rounded-full bg-[#0c1017] border border-[#1e2636] caption-5 font-mono text-[#cbd5e1]">
                <span className="relative flex h-2 w-2">
                  <span
                    className={`live-pulse-ring absolute inline-flex h-full w-full rounded-full ${
                      wsStatus === "live" ? "bg-[#22c55e]" : "bg-[#f59e0b]"
                    }`}
                  />
                  <span
                    className={`relative inline-flex rounded-full h-2 w-2 ${
                      wsStatus === "live" ? "bg-[#22c55e]" : "bg-[#f59e0b]"
                    }`}
                  />
                </span>
                {wsStatus === "live" ? "LIVE HYPERCORE" : "STREAM SYNC"}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <h1 className="text-5xl sm:text-6xl font-semibold tracking-tight uppercase hero-heading-gradient leading-none">
                {activeAsset.codeLabel}
              </h1>
              <span className="caption-3 font-mono tracking-[0.18em] text-[#60a5fa] uppercase">
                {activeAsset.subtitle}
              </span>
            </div>

            <p className="body-3 text-[#8e96a4] max-w-[480px]">{activeAsset.description}</p>

            {/* Bordered Uppercase Spec Pills */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {activeAsset.specs.map((spec) => (
                <span
                  key={spec}
                  className="py-1 px-2.5 rounded-md bg-[#0c1017]/90 border border-[#1e2636] caption-5 font-mono tracking-wider text-[#cbd5e1] uppercase"
                >
                  {spec}
                </span>
              ))}
            </div>

            {/* Live Price + Projected Savings Readout */}
            <div className="flex flex-wrap items-end gap-6 pt-2">
              <div className="flex flex-col gap-0.5">
                <span className="caption-5 font-mono text-[#8e96a4] uppercase tracking-wider">
                  HyperCore Mid
                </span>
                <div className="flex items-baseline gap-2.5">
                  <span
                    key={`${activeAsset.symbol}-${activeContext.updatedAtMs}`}
                    className={`text-3xl sm:text-4xl font-semibold font-mono tabular-nums text-white rounded px-1 -ml-1 ${
                      activeContext.tickDir === "up"
                        ? "tick-flash-up"
                        : activeContext.tickDir === "down"
                          ? "tick-flash-down"
                          : ""
                    }`}
                  >
                    ${fmtPx(livePrice, activeAsset.priceDecimals)}
                  </span>
                  <span
                    className={`caption-3 font-mono tabular-nums ${
                      isUp ? "text-[#22c55e]" : "text-[#ef4444]"
                    }`}
                  >
                    {isUp ? "+" : ""}
                    {activeContext.change24hPct.toFixed(2)}%
                  </span>
                </div>
              </div>

              {tcaPreview && (
                <div className="flex flex-col gap-0.5 pb-1">
                  <span className="caption-5 font-mono text-[#8e96a4] uppercase tracking-wider">
                    Est. Iceberg Savings
                  </span>
                  <span className="title-2 font-mono tabular-nums text-[#60a5fa]">
                    ${Math.round(tcaPreview.projectedSavingsUsd).toLocaleString()} ({tcaPreview.projectedSavingsBps} bps)
                  </span>
                </div>
              )}
            </div>

            {/* Primary Cobalt Pill CTA + View Specs Trigger */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link href="/desk" className="btn-primary !px-5">
                <span>OPEN DESK</span>
                <ArrowUpRight size={16} weight="bold" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="btn-secondary !px-5"
              >
                <Crosshair size={15} weight="bold" aria-hidden="true" />
                <span>INSPECT SPECS</span>
              </button>
            </div>
          </div>

          {/* RIGHT / CENTER: Rotating Mechanical Vernier Caliper Dial */}
          <div className="md:col-span-7 relative flex flex-col items-center justify-center min-h-[380px] sm:min-h-[460px]">
            {/* Ambient Cobalt Horizon Glow behind upper dial rim */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[380px] h-[380px] sm:w-[500px] sm:h-[500px] rounded-full"
              style={{
                background:
                  "radial-gradient(circle, rgba(37,99,235,0.22) 0%, rgba(15,41,92,0.12) 48%, rgba(5,7,10,0) 74%)"
              }}
            />

            {/* Main Circular Rotating Dial Housing */}
            <div className="relative w-[330px] h-[330px] sm:w-[460px] sm:h-[460px] flex items-center justify-center">
              {/* Rotating Precision SVG Caliper Ring */}
              <div
                style={{ transform: `rotate(${rotationDeg}deg)` }}
                className="absolute inset-0 transition-transform duration-700 ease-vernier"
              >
                <svg viewBox="0 0 460 460" className="w-full h-full" aria-hidden="true">
                  <defs>
                    <path
                      id="vernierRimPath"
                      d="M 230,230 m -198,0 a 198,198 0 1,1 396,0 a 198,198 0 1,1 -396,0"
                    />
                  </defs>
                  {/* Outer bezel ring */}
                  <circle cx="230" cy="230" r="222" fill="#090d14" stroke="#1e2636" strokeWidth="1.5" />
                  <circle cx="230" cy="230" r="184" fill="#070a10" stroke="#1e2636" strokeWidth="1" />
                  <circle cx="230" cy="230" r="142" fill="#0a0e16" stroke="#243047" strokeWidth="1" strokeDasharray="3 5" />

                  {/* Curved engraved rim legend */}
                  <text
                    fill="#64748b"
                    fontSize="10"
                    letterSpacing="4.2"
                    fontFamily="var(--font-geist-mono), monospace"
                  >
                    <textPath href="#vernierRimPath" startOffset="2%">
                      VERNIER PROTOCOL · PRE-WINDOW PROTOTYPE · ELYSIUM ADAPTERS · SEALED ICEBERG ·
                    </textPath>
                  </text>

                  {/* 72 Engraved Vernier Degree Tick Marks */}
                  {Array.from({ length: 72 }).map((_, i) => {
                    const angle = (i * 5 * Math.PI) / 180;
                    const isMajor = i % 6 === 0;
                    const isMid = i % 3 === 0;
                    const rOuter = 182;
                    const rInner = isMajor ? 166 : isMid ? 172 : 176;
                    const x1 = Number((230 + Math.cos(angle) * rOuter).toFixed(2));
                    const y1 = Number((230 + Math.sin(angle) * rOuter).toFixed(2));
                    const x2 = Number((230 + Math.cos(angle) * rInner).toFixed(2));
                    const y2 = Number((230 + Math.sin(angle) * rInner).toFixed(2));
                    return (
                      <line
                        key={i}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={isMajor ? "#60a5fa" : "#2b364d"}
                        strokeWidth={isMajor ? "1.6" : "1"}
                      />
                    );
                  })}
                </svg>

                {/* 4 Interactive Asset Stations pinned around the Rotating Ring */}
                {SUPPORTED_ASSETS.map((asset, idx) => {
                  const angleDeg = STATION_ANGLES[idx] - 90; // place index 0 at top 12 o'clock
                  const rad = (angleDeg * Math.PI) / 180;
                  const radiusPct = 39.5;
                  const leftPct = Number((50 + Math.cos(rad) * radiusPct).toFixed(4));
                  const topPct = Number((50 + Math.sin(rad) * radiusPct).toFixed(4));
                  const isActive = idx === activeIndex;
                  const isHovered = hoveredIdx === idx;
                  const ctx = contexts[asset.symbol];

                  return (
                    <button
                      key={asset.symbol}
                      type="button"
                      onClick={() => {
                        if (isActive) {
                          setDrawerOpen(true);
                        } else {
                          setActiveIndex(idx);
                        }
                      }}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        transform: `translate(-50%, -50%) rotate(${-rotationDeg}deg)`
                      }}
                      aria-label={`Select ${asset.codeLabel}`}
                      className={`absolute w-[92px] h-[64px] sm:w-[114px] sm:h-[74px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all duration-500 ease-vernier ${
                        isActive
                          ? "bg-[#111927] border border-[#3b82f6] shadow-[0_0_24px_-4px_rgba(59,130,246,0.65)] scale-110 z-20"
                          : "bg-[#0c1017]/90 border border-[#243047] hover:border-[#60a5fa]/70 z-10"
                      }`}
                    >
                      {/* Viewfinder Targeting Reticle on hover or active */}
                      {(isHovered || isActive) && (
                        <>
                          <span className="reticle-corner -top-1.5 -left-1.5 !w-2.5 !h-2.5 border-t border-l !border-[#60a5fa]" />
                          <span className="reticle-corner -top-1.5 -right-1.5 !w-2.5 !h-2.5 border-t border-r !border-[#60a5fa]" />
                          <span className="reticle-corner -bottom-1.5 -left-1.5 !w-2.5 !h-2.5 border-b border-l !border-[#60a5fa]" />
                          <span className="reticle-corner -bottom-1.5 -right-1.5 !w-2.5 !h-2.5 border-b border-r !border-[#60a5fa]" />
                        </>
                      )}
                      <span className="caption-3 font-mono text-white tracking-wider">{asset.symbol}</span>
                      <span className="caption-5 font-mono tabular-nums text-[#8e96a4]">
                        ${fmtPx(ctx?.midPrice ?? asset.fallbackMidUsd, asset.priceDecimals)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Center Fixed Precision Readout Core (Aperture Spotlight Window) */}
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                onMouseEnter={() => setHoveredIdx(activeIndex)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="group relative z-10 w-[168px] h-[168px] sm:w-[208px] sm:h-[208px] rounded-full bg-[#090d14] border border-[#243047] flex flex-col items-center justify-center gap-2 transition-all duration-500 ease-vernier hover:border-[#3b82f6] hover:shadow-[0_0_48px_-8px_rgba(37,99,235,0.55)]"
                aria-label={`Inspect live ${activeAsset.symbol} order book depth and contract specifications`}
              >
                {/* Crosshair ticks inside center aperture */}
                <span className="absolute top-3 left-1/2 -translate-x-1/2 h-2 w-px bg-[#3b82f6]" aria-hidden="true" />
                <span className="absolute bottom-3 left-1/2 -translate-x-1/2 h-2 w-px bg-[#3b82f6]" aria-hidden="true" />
                <span className="absolute left-3 top-1/2 -translate-y-1/2 w-2 h-px bg-[#3b82f6]" aria-hidden="true" />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 w-2 h-px bg-[#3b82f6]" aria-hidden="true" />

                <span className="caption-5 font-mono tracking-[0.2em] text-[#60a5fa] uppercase">
                  VERNIER · {activeAsset.symbol}
                </span>
                <span className="heading-4 font-mono tabular-nums text-white">
                  ${fmtPx(livePrice, activeAsset.priceDecimals)}
                </span>
                <span className="caption-5 font-mono text-[#8e96a4]">
                  Spread {livePreview?.book.spreadBps ?? 2} bps
                </span>

                <span className="mt-1 inline-flex items-center gap-1 py-0.5 px-2.5 rounded-full bg-[#2563eb] text-white caption-5 font-mono tracking-wider uppercase transition-transform duration-300 ease-vernier group-hover:scale-105">
                  <Crosshair size={11} weight="bold" aria-hidden="true" />
                  <span>VIEW DETAILS</span>
                </span>
              </button>
            </div>

            {/* Dial Prev / Next Stepper Controls */}
            <div className="mt-5 flex items-center gap-3 z-10">
              <button
                type="button"
                onClick={stepPrev}
                aria-label="Rotate dial to previous market"
                className="h-9 w-9 rounded-full bg-[#0c1017] border border-[#1e2636] flex items-center justify-center text-[#8e96a4] hover:text-white hover:border-[#3b82f6] transition-colors duration-300 ease-vernier"
              >
                <ArrowLeft size={15} weight="bold" aria-hidden="true" />
              </button>
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0c1017] border border-[#1e2636]">
                {SUPPORTED_ASSETS.map((a, idx) => (
                  <button
                    key={a.symbol}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    aria-label={`Rotate dial to ${a.symbol}`}
                    className={`h-1.5 rounded-full transition-all duration-300 ease-vernier ${
                      idx === activeIndex ? "w-5 bg-[#3b82f6]" : "w-1.5 bg-[#2b364d] hover:bg-[#60a5fa]"
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={stepNext}
                aria-label="Rotate dial to next market"
                className="h-9 w-9 rounded-full bg-[#0c1017] border border-[#1e2636] flex items-center justify-center text-[#8e96a4] hover:text-white hover:border-[#3b82f6] transition-colors duration-300 ease-vernier"
              >
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Live 4-Market Telemetry Strip */}
        <div className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-3">
          {SUPPORTED_ASSETS.map((asset, idx) => {
            const ctx = contexts[asset.symbol];
            const up = (ctx?.change24hPct ?? 0) >= 0;
            const active = idx === activeIndex;
            return (
              <button
                key={asset.symbol}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`p-3.5 rounded-xl text-left flex items-center justify-between gap-2 transition-all duration-300 ease-vernier border ${
                  active
                    ? "bg-[#111927] border-[#3b82f6]/70"
                    : "bg-[#0c1017]/80 border-[#1e2636] hover:border-[#2b364d]"
                }`}
              >
                <div className="flex flex-col gap-0.5">
                  <span className="caption-3 font-mono text-white">{asset.codeLabel}</span>
                  <span className="caption-5 font-mono text-[#8e96a4]">
                    Vol {ctx?.dayVolumeUsd ? fmtUsdCompact(ctx.dayVolumeUsd) : "Live"}
                  </span>
                </div>
                <div className="flex flex-col items-end gap-0.5 tabular-nums">
                  <span className="caption-3 font-mono text-white">
                    ${fmtPx(ctx?.midPrice ?? asset.fallbackMidUsd, asset.priceDecimals)}
                  </span>
                  <span className={`caption-5 font-mono ${up ? "text-[#22c55e]" : "text-[#ef4444]"}`}>
                    {up ? "+" : ""}
                    {(ctx?.change24hPct ?? 0).toFixed(2)}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* SLIDE-OVER SPEC & LIVE DEPTH DRAWER (Aperture PIP 90 Drawer equivalent) */}
      <div
        aria-hidden={!drawerOpen}
        className={`fixed inset-0 z-50 transition-opacity duration-300 ease-vernier ${
          drawerOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <div onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-[#020305]/70 backdrop-blur-sm" />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={`${activeAsset.codeLabel} live specification drawer`}
          style={{ transform: drawerOpen ? "translateX(0)" : "translateX(100%)" }}
          className="absolute right-0 top-0 h-full w-full max-w-[440px] bg-[#0a0e15] border-l border-[#1e2636] p-6 flex flex-col justify-between gap-6 overflow-y-auto vernier-scroll transition-transform duration-500 ease-vernier"
        >
          <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <span className="caption-5 font-mono tracking-[0.18em] text-[#60a5fa] uppercase">
                  {activeAsset.indexLabel} · LIVE INSTRUMENT SHEET
                </span>
                <h2 className="heading-4 uppercase text-white">{activeAsset.codeLabel}</h2>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close specification drawer"
                className="h-9 w-9 rounded-full bg-[#111722] border border-[#243047] flex items-center justify-center text-[#8e96a4] hover:text-white transition-colors"
              >
                <X size={16} weight="bold" aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[#0f1520] border border-[#1e2636] flex items-center justify-between">
              <div className="flex flex-col gap-0.5">
                <span className="caption-5 font-mono text-[#8e96a4]">LIVE HYPERCORE MID</span>
                <span className="heading-5 font-mono tabular-nums text-white">
                  ${fmtPx(livePrice, activeAsset.priceDecimals)}
                </span>
              </div>
              <div className="flex flex-col items-end gap-0.5">
                <span className="caption-5 font-mono text-[#8e96a4]">24H CHANGE / FUNDING</span>
                <span className="caption-3 font-mono tabular-nums text-[#22c55e]">
                  {isUp ? "+" : ""}
                  {activeContext.change24hPct.toFixed(2)}% · {(activeContext.fundingRatePct).toFixed(4)}%
                </span>
              </div>
            </div>

            <p className="body-6 text-[#8e96a4]">{activeAsset.description}</p>

            {/* 2-Column Technical Spec Grid (like Aperture camera spec sheet) */}
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { label: "READ ADAPTER", value: "EL1Read (Pending ArbOS)" },
                { label: "WRITE ADAPTER", value: "CoreWriter (Engine-Gated)" },
                { label: "ANTI-SPOOF RING", value: "3 ArbSys Blocks" },
                { label: "ORACLE VERIFIER", value: "CoinGecko EIP-712" },
                { label: "PRIVACY MODEL", value: "keccak256 Iceberg" },
                { label: "CUSTODY MODEL", value: "Trade-Only Agent" }
              ].map((spec) => (
                <div
                  key={spec.label}
                  className="p-3 rounded-lg bg-[#0f1520] border border-[#1e2636] flex flex-col gap-0.5"
                >
                  <span className="caption-5 font-mono text-[#64748b]">{spec.label}</span>
                  <span className="caption-3 font-mono text-white">{spec.value}</span>
                </div>
              ))}
            </div>

            {/* Live Mini Ask Ladder */}
            {livePreview && (
              <div className="p-3.5 rounded-xl bg-[#0f1520] border border-[#1e2636] flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="caption-4 font-mono text-white uppercase">Live Ask Depth (Top 5)</span>
                  <span className="caption-5 font-mono text-[#60a5fa]">
                    CG VWAP ${fmtPx(livePreview.regime.globalVwapUsd, activeAsset.priceDecimals)}
                  </span>
                </div>
                {livePreview.book.asks.map((lvl, i) => (
                  <div key={i} className="grid grid-cols-3 caption-4 font-mono tabular-nums">
                    <span className="text-[#ef4444]">${fmtPx(lvl.price, activeAsset.priceDecimals)}</span>
                    <span className="text-right text-white">
                      {lvl.size.toLocaleString(undefined, { maximumFractionDigits: activeAsset.sizeDecimals })}
                    </span>
                    <span className="text-right text-[#8e96a4]">
                      ${Math.round(lvl.notionalUsd).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Safeguard Checkmark Pills */}
            <div className="flex flex-wrap gap-2">
              {["NON-CUSTODIAL", "3-BLOCK PERSISTENCE", "EIP-712 VERIFIED", "SELF-HEALING"].map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 py-1 px-2.5 rounded-full bg-[#111722] border border-[#243047] caption-5 font-mono text-[#cbd5e1]"
                >
                  <CheckCircle size={12} weight="fill" className="text-[#22c55e]" aria-hidden="true" />
                  <span>{tag}</span>
                </span>
              ))}
            </div>
          </div>

          <Link href="/desk" className="btn-primary w-full justify-center !py-3">
            <ShieldCheck size={16} weight="fill" aria-hidden="true" />
            <span>EXECUTE {activeAsset.symbol} ON DESK</span>
            <ArrowRight size={15} weight="bold" aria-hidden="true" />
          </Link>
        </aside>
      </div>
    </section>
  );
}
