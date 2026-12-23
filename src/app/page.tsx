import React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle,
  Compass,
  EyeSlash,
  Gauge,
  GlobeHemisphereWest,
  LockKey,
  ShieldCheck
} from "@phosphor-icons/react/dist/ssr";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { ScrollReveal } from "@/components/ScrollReveal";
import { TaglineReveal } from "@/components/TaglineReveal";
import { VernierHeroDial } from "@/components/VernierHeroDial";

const BENEFITS = [
  {
    icon: EyeSlash,
    title: "Zero parent order size leakage",
    detail:
      "Total mandate size stays hidden behind an on chain keccak256 hash commitment until execution finishes, preventing searchers on Elysium from front running remaining treasury volume."
  },
  {
    icon: Gauge,
    title: "Three block anti spoofing persistence",
    detail:
      "Vernier samples order book depth across distinct 100 ms Arbitrum Orbit blocks via a pluggable EL1Read adapter (simulated in sandbox today until Elysium ArbOS activation) and clamps child orders to the minimum persisted depth."
  },
  {
    icon: GlobeHemisphereWest,
    title: "CoinGecko cross venue circuit breaker",
    detail:
      "Every slice verifies an EIP 712 signed CoinGecko global VWAP and realized volatility attestation on chain, pausing aggressive execution whenever HyperCore experiences a local squeeze."
  },
  {
    icon: LockKey,
    title: "Funds never leave your HyperCore account",
    detail:
      "ElysiumCoreWriter routes child orders through a restricted HyperCore trade only agent that can place and cancel orders on your behalf while lacking withdrawal or transfer permissions."
  }
];

const STEPS = [
  {
    step: "01",
    title: "Bind your HyperCore trade only agent",
    description:
      "Authorize a trade only API agent on your HyperCore account and register it with VernierEngine on Elysium L2. Custody and margin stay inside HyperCore."
  },
  {
    step: "02",
    title: "Commit a sealed iceberg mandate",
    description:
      "Submit your keccak256 size commitment along with explicit invariants for maximum slippage, visible depth participation, local spread, and CoinGecko cross venue dislocation."
  },
  {
    step: "03",
    title: "Execute depth slices and reveal TCA proof",
    description:
      "Each slice reads order book ladders through the pluggable EL1Read adapter (simulated in sandbox today until ArbOS activation), emits a limit protected IOC intent through the engine gated CoreWriter adapter, reconciles callbacks, and unlocks a TCA receipt."
  }
];

const SAFEGUARD_PROOFS = [
  {
    guard: "100 ms spoof wall filter",
    input: "ArbSys(0x64).arbBlockNumber() + EL1Read L2 ladder",
    response: "Clamps child slice to min(depth_t0, depth_t1, depth_t2) across distinct Elysium blocks"
  },
  {
    guard: "Cross venue squeeze guard",
    input: "EIP 712 CoinGecko global VWAP vs EL1Read mid",
    response: "Emits SlicePaused(COINGECKO_DISLOCATION) on chain when local premium exceeds threshold"
  },
  {
    guard: "Sequencer freshness check",
    input: "EL1Read adapter snapshot + millisecond timestamp",
    response: "Rejects stale snapshots and enforces monotonic HyperCore block progression"
  },
  {
    guard: "In flight double fill lock",
    input: "Nonce keyed ACTIVE to IN_FLIGHT state machine",
    response: "Blocks overlapping child slices until ElysiumCoreWriter reconciles the active intent"
  },
  {
    guard: "Self healing callback recovery",
    input: "EL1Read adapter position delta after block timeout",
    response: "Recovers dropped keeper callbacks by reading actual settled HyperCore position deltas"
  }
];

const FAQS = [
  {
    question: "Why put an execution mandate on Elysium instead of running a private Python script?",
    answer:
      "When a single trader executes their own personal funds, a private script works fine. The moment capital is delegated, such as a DAO treasury running token buybacks, a vault strategist rebalancing LP capital, or an AI agent trading a user account, an off chain script demands blind trust. Vernier enforces hard market microstructure limits on chain and produces an auditable execution proof."
  },
  {
    question: "Does publishing a mandate on chain let HFT bots front run our remaining order size?",
    answer:
      "No. Vernier never writes total parent size to public calldata or storage during execution. CreateMandate stores only sizeCommitment = keccak256(totalSize, salt, scheduleSeed) plus per slice safety rules. Observers cannot tell whether one slice or two hundred slices remain until you call revealAndCompleteMandate after fills settle."
  },
  {
    question: "How does Vernier defend against order book spoofing across the asynchronous write gap?",
    answer:
      "Vernier targets Elysium's upcoming EL1Read and ElysiumCoreWriter precompiles across roughly 150 to 350 milliseconds, where naive single block depth checks can be baited by flashed walls. Vernier maintains a rolling three block depth ring keyed by ArbSys arbBlockNumber and sizes each IOC slice against the minimum persisted depth."
  },
  {
    question: "Can Vernier or a compromised keeper withdraw funds from my HyperCore account?",
    answer:
      "Never. Vernier holds zero user funds and zero token allowances. ElysiumCoreWriter submits intents through HyperCore native trade only API agents, which HyperCore restricts at consensus level to order placement and cancellation only."
  },
  {
    question: "How does CoinGecko market data control smart contract execution decisions?",
    answer:
      "EL1Read sees only the local HyperCore book, not whether global CEX liquidity on Binance, Bybit, or Coinbase has diverged. Our signer service verifies CoinGecko cross venue tickers, 24 hour global volume, and OHLC log-return realized volatility (when live OHLC is available) into an EIP 712 RegimeAttestation checked inside VernierRegimeVerifier.sol."
  },
  {
    question: "What happens if an asynchronous ElysiumCoreWriter callback is delayed or duplicated?",
    answer:
      "Every emitted intent locks the mandate in IN_FLIGHT under a unique clientNonce. Duplicate callbacks are ignored idempotently without reverting. If a keeper callback stalls past callbackTimeoutArbBlocks, anyone can invoke reconcileStuckIntentViaEL1Read to read the actual HyperCore position delta from EL1Read and safely unlock the mandate."
  },
  {
    question: "How does Vernier differ from native Hyperliquid TWAP orders?",
    answer:
      "Native TWAP slices orders on a blind clock regardless of whether visible order book depth just vanished, whether spread widened threefold, or whether HyperCore is temporarily dislocated from global spot venues. Vernier adapts slice size to live persisted book depth, pauses during toxic regimes, and writes a permanent TCA receipt comparing achieved VWAP against arrival sweep cost."
  }
];

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#05070a] text-white">
      <Navbar />

      <main id="main-content" className="flex-1">
        {/* 1. APERTURE-INSPIRED ROTATING VERNIER CALIPER HERO */}
        <VernierHeroDial />

        {/* 2. MANDATORY WORD-BY-WORD SCROLL REVEAL */}
        <TaglineReveal text="Blind time sliced bots broadcast your intent and walk thin books. Vernier samples live HyperCore depth across sub second Elysium blocks, conceals parent size behind a hash commitment, and proves every fill on chain." />

        {/* 3. CORE BENEFITS */}
        <section className="py-20 px-4 bg-[#080b10] border-y border-[#1e2636]">
          <ScrollReveal className="mx-auto max-w-7xl flex flex-col gap-12">
            <div className="flex flex-col gap-4 max-w-[680px]">
              <span className="caption-3 font-mono tracking-[0.18em] text-[#60a5fa] uppercase">
                Why naive execution leaks value
              </span>
              <h2 className="heading-3 text-white">
                Large orders fail when execution ignores live market depth.
              </h2>
              <p className="body-3 text-[#8e96a4]">
                Firing a market sweep walks thin price levels immediately. Handing size to an opaque off chain
                bot removes auditability, while publishing a plain on chain TWAP exposes your remaining size
                to every searcher watching the chain.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {BENEFITS.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="group p-6 rounded-2xl bg-[#0c1017] border border-[#1e2636] hover:border-[#3b82f6]/50 flex flex-col gap-4 transition-all duration-500 ease-vernier"
                  >
                    <div className="h-11 w-11 rounded-xl bg-[#111722] border border-[#243047] group-hover:border-[#3b82f6]/60 flex items-center justify-center transition-colors duration-300">
                      <Icon size={22} className="text-[#60a5fa]" aria-hidden="true" />
                    </div>
                    <div className="flex flex-col gap-2">
                      <h3 className="title-1 text-white">{item.title}</h3>
                      <p className="body-6 text-[#8e96a4]">{item.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollReveal>
        </section>

        {/* 4. HOW IT WORKS */}
        <section id="how-it-works" className="py-20 px-4 bg-[#05070a]">
          <ScrollReveal className="mx-auto max-w-7xl flex flex-col gap-12">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="flex flex-col gap-4 max-w-[680px]">
                <span className="caption-3 font-mono tracking-[0.18em] text-[#60a5fa] uppercase">
                  Three step execution loop
                </span>
                <h2 className="heading-3 text-white">
                  Closed loop execution via pluggable EL1Read and CoreWriter adapters.
                </h2>
              </div>
              <Link href="/desk?tour=1" className="btn-secondary w-fit">
                <Compass size={16} weight="bold" aria-hidden="true" />
                <span>Launch interactive UI tour</span>
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {STEPS.map((item) => (
                <div
                  key={item.step}
                  className="p-6 rounded-2xl bg-[#0c1017] border border-[#1e2636] flex flex-col justify-between gap-8"
                >
                  <span className="heading-4 font-mono text-[#60a5fa]">{item.step}</span>
                  <div className="flex flex-col gap-2">
                    <h3 className="title-1 text-white">{item.title}</h3>
                    <p className="body-6 text-[#8e96a4]">{item.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </ScrollReveal>
        </section>

        {/* 5. SAFEGUARD MATRIX */}
        <section id="proof" className="py-20 px-4 bg-[#080b10] border-y border-[#1e2636]">
          <ScrollReveal className="mx-auto max-w-7xl flex flex-col gap-12">
            <div className="flex flex-col gap-4 max-w-[680px]">
              <span className="caption-3 font-mono tracking-[0.18em] text-[#60a5fa] uppercase">
                On chain invariants
              </span>
              <h2 className="heading-3 text-white">
                Every slice decision is enforced and recorded in Solidity.
              </h2>
              <p className="body-3 text-[#8e96a4]">
                When liquidity thins or cross venue prices diverge, Vernier does not blindly dump or silently
                fail off chain. It emits an auditable SlicePaused event recording the exact precompile and
                CoinGecko metrics that triggered protection.
              </p>
            </div>

            <div className="p-4 rounded-3xl bg-[#0c1017] border border-[#1e2636] flex flex-col gap-2.5">
              {SAFEGUARD_PROOFS.map((row) => (
                <div
                  key={row.guard}
                  className="p-4 rounded-xl bg-[#111722] border border-[#1e2636] grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
                >
                  <div className="md:col-span-3 flex items-center gap-2">
                    <ShieldCheck size={18} weight="fill" className="text-[#3b82f6] shrink-0" aria-hidden="true" />
                    <span className="body-4 text-white">{row.guard}</span>
                  </div>
                  <div className="md:col-span-4">
                    <span className="caption-4 font-mono text-[#60a5fa]">{row.input}</span>
                  </div>
                  <div className="md:col-span-5">
                    <span className="body-6 text-[#cbd5e1]">{row.response}</span>
                  </div>
                </div>
              ))}
            </div>
          </ScrollReveal>
        </section>

        {/* 6. TECHNICAL FAQ */}
        <section id="faq" className="py-20 px-4 bg-[#05070a]">
          <ScrollReveal className="mx-auto max-w-4xl flex flex-col gap-12">
            <div className="flex flex-col gap-4 max-w-[680px]">
              <span className="caption-3 font-mono tracking-[0.18em] text-[#60a5fa] uppercase">
                Technical FAQ
              </span>
              <h2 className="heading-3 text-white">Questions from treasuries, desks, and auditors.</h2>
            </div>

            <div className="flex flex-col gap-3">
              {FAQS.map((faq) => (
                <article
                  key={faq.question}
                  className="p-6 rounded-2xl bg-[#0c1017] border border-[#1e2636] flex flex-col gap-2.5"
                >
                  <h3 className="title-2 text-white">{faq.question}</h3>
                  <p className="body-6 text-[#8e96a4]">{faq.answer}</p>
                </article>
              ))}
            </div>
          </ScrollReveal>
        </section>

        {/* 7. FINAL CTA */}
        <section className="py-20 px-4 bg-[#05070a]">
          <ScrollReveal className="aperture-stage mx-auto max-w-5xl p-8 md:p-12 rounded-3xl border border-[#243047] flex flex-col items-start gap-6">
            <div className="inline-flex items-center gap-2 py-1 px-3 rounded-full bg-[#111722] border border-[#243047]">
              <CheckCircle size={15} weight="fill" className="text-[#22c55e]" aria-hidden="true" />
              <span className="caption-4 font-mono tracking-wider text-white uppercase">
                Zero custody risk · Live WebSocket charts · Guided UI tour
              </span>
            </div>

            <h2 className="heading-3 text-white max-w-[680px]">
              Stream live HyperCore books and test sealed execution inside your browser.
            </h2>

            <p className="body-3 text-[#8e96a4] max-w-[680px]">
              Run real compiled VernierEngine Solidity bytecode against live HyperCore candles, WebSocket L2
              ladders, and signed CoinGecko regime attestations, or connect directly to Elysium Testnet and
              Mainnet.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Link href="/desk" className="btn-primary !px-5">
                <span>OPEN DESK</span>
                <ArrowUpRight size={16} weight="bold" aria-hidden="true" />
              </Link>
              <Link href="/desk?tour=1" className="btn-secondary !px-5">
                <Compass size={16} weight="bold" aria-hidden="true" />
                <span>TAKE GUIDED TOUR</span>
              </Link>
            </div>
          </ScrollReveal>
        </section>
      </main>

      <Footer />
    </div>
  );
}
