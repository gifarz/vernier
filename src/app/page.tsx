import React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle,
  Cube,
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
import { HeroTcaWidget } from "@/components/HeroTcaWidget";

const BENEFITS = [
  {
    icon: EyeSlash,
    title: "Zero parent order size leakage",
    detail:
      "Total mandate size stays hidden behind an on chain keccak256 hash commitment until execution finishes, preventing predatory traders on Elysium from front running remaining treasury volume."
  },
  {
    icon: Gauge,
    title: "Three block anti spoofing persistence",
    detail:
      "Vernier samples EL1Read order book depth across distinct 100 ms Arbitrum Orbit blocks and sizes child orders against the persisted minimum depth, defeating fleeting fake walls."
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
      "Each slice reads live EL1Read ladders, emits a limit protected IOC order through ElysiumCoreWriter, reconciles callbacks, and unlocks a cryptographic implementation shortfall receipt."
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
    input: "EL1Read hcBlockNumber and millisecond timestamp",
    response: "Rejects stale snapshots and enforces monotonic HyperCore block progression"
  },
  {
    guard: "In flight double fill lock",
    input: "Nonce keyed ACTIVE to IN_FLIGHT state machine",
    response: "Blocks overlapping child slices until ElysiumCoreWriter reconciles the active intent"
  },
  {
    guard: "Self healing callback recovery",
    input: "EL1Read.getUserPosition() delta after block timeout",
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
      "Because EL1Read and ElysiumCoreWriter operate across a roughly 150 to 350 millisecond round trip, a naive single block depth check can be baited by a flashed wall on HyperCore. Vernier maintains a rolling three block depth ring keyed by ArbSys arbBlockNumber and sizes each IOC limit slice against the minimum persisted depth across multiple 100 ms Elysium blocks."
  },
  {
    question: "Can Vernier or a compromised keeper withdraw funds from my HyperCore account?",
    answer:
      "Never. Vernier holds zero user funds and zero token allowances. ElysiumCoreWriter submits intents through HyperCore native trade only API agents, which HyperCore restricts at consensus level to order placement and cancellation only."
  },
  {
    question: "How does CoinGecko market data control smart contract execution decisions?",
    answer:
      "EL1Read sees only the local HyperCore book, not whether global CEX liquidity on Binance, Bybit, or Coinbase has diverged. Our oracle service aggregates live CoinGecko cross venue tickers, 24 hour global volume, and OHLC realized volatility into an EIP 712 signed RegimeAttestation verified inside VernierRegimeVerifier.sol. If HyperCore trades at a localized squeeze premium, the contract pauses aggressive fills automatically."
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
    <div className="min-h-screen flex flex-col bg-[#000000] text-white">
      <Navbar />

      <main id="main-content" className="flex-1">
        {/* 1. HERO SECTION (Strict A2, A4, B5 compliance: single primary CTA, max 680px copy, text gradient) */}
        <section className="pt-24 pb-16 md:pt-24 md:pb-20 px-4 bg-[#000000]">
          <div className="mx-auto max-w-6xl flex flex-col gap-12">
            <div className="flex flex-col gap-6 pt-8">
              <div className="inline-flex items-center gap-2 w-fit py-1 px-3 rounded-lg bg-[#181818] border border-[#313131]">
                <Cube size={16} className="text-white" aria-hidden="true" />
                <span className="caption-1 text-[#9B9B9B]">
                  Built on Elysium L2 · Native EL1Read and ElysiumCoreWriter
                </span>
              </div>

              <h1 className="heading-1 hero-heading-gradient max-w-[680px]">
                Execute large HyperCore size
                <br />
                without moving the book.
              </h1>

              <p className="body-3 text-[#9B9B9B] max-w-[680px]">
                Vernier slices protocol buybacks, DAO treasury orders, and vault rebalances into sealed,
                depth calibrated child orders on Elysium L2 while custody stays inside your HyperCore account.
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4 pt-2">
                <Link href="/desk" className="btn-primary w-fit">
                  <span>Open execution desk</span>
                  <ArrowUpRight size={18} weight="bold" aria-hidden="true" />
                </Link>

                <span className="caption-2 text-[#9B9B9B]">
                  100 ms Orbit block cadence · Zero custody transfer · On chain TCA receipt
                </span>
              </div>
            </div>

            <HeroTcaWidget />
          </div>
        </section>

        {/* 2. MANDATORY TAGLINE REVEAL SECTION (Strict B11 word by word scroll activation) */}
        <TaglineReveal text="Blind time sliced bots broadcast your intent and walk thin books. Vernier samples live HyperCore depth across sub second Elysium blocks, conceals parent size behind a hash commitment, and proves every fill on chain." />

        {/* 3. PROBLEM TO SOLUTION + BENEFITS (A2 & A6) */}
        <section className="py-20 px-4 bg-[#181818]">
          <ScrollReveal className="mx-auto max-w-6xl flex flex-col gap-12">
            <div className="flex flex-col gap-4 max-w-[680px]">
              <span className="caption-3 font-mono text-[#9B9B9B] uppercase">Why naive execution leaks value</span>
              <h2 className="heading-3 text-white">
                Large orders fail when execution ignores live market depth.
              </h2>
              <p className="body-3 text-[#9B9B9B]">
                Firing a market sweep walks thin price levels immediately. Handing size to an opaque off chain
                bot removes auditability, while publishing a plain on chain TWAP exposes your remaining size
                to every searcher watching the chain.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {BENEFITS.map((item) => {
                const Icon = item.icon;
                // Outer rounded-2xl (16px) with p-6 (24px -> gap >= 24, inner icon box stands independently)
                return (
                  <div
                    key={item.title}
                    className="p-6 rounded-2xl bg-[#1F1F1F] border border-[#313131] flex flex-col gap-4"
                  >
                    <div className="h-10 w-10 rounded-lg bg-[#272727] border border-[#313131] flex items-center justify-center">
                      <Icon size={20} className="text-white" aria-hidden="true" />
                    </div>
                    <div className="flex flex-col gap-2">
                      <h3 className="title-1 text-white">{item.title}</h3>
                      <p className="body-6 text-[#9B9B9B]">{item.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollReveal>
        </section>

        {/* 4. HOW IT WORKS (3 concrete architectural steps) */}
        <section id="how-it-works" className="py-20 px-4 bg-[#000000]">
          <ScrollReveal className="mx-auto max-w-6xl flex flex-col gap-12">
            <div className="flex flex-col gap-4 max-w-[680px]">
              <span className="caption-3 font-mono text-[#9B9B9B] uppercase">Three step execution loop</span>
              <h2 className="heading-3 text-white">
                Closed loop execution across EL1Read and ElysiumCoreWriter.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {STEPS.map((item) => (
                <div
                  key={item.step}
                  className="p-6 rounded-2xl bg-[#181818] border border-[#313131] flex flex-col justify-between gap-6"
                >
                  <span className="heading-4 font-mono text-[#9B9B9B]">{item.step}</span>
                  <div className="flex flex-col gap-2">
                    <h3 className="title-1 text-white">{item.title}</h3>
                    <p className="body-6 text-[#9B9B9B]">{item.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </ScrollReveal>
        </section>

        {/* 5. VERIFIABLE PROOF & SAFEGUARD MATRIX */}
        <section id="proof" className="py-20 px-4 bg-[#181818]">
          <ScrollReveal className="mx-auto max-w-6xl flex flex-col gap-12">
            <div className="flex flex-col gap-4 max-w-[680px]">
              <span className="caption-3 font-mono text-[#9B9B9B] uppercase">On chain invariants</span>
              <h2 className="heading-3 text-white">
                Every slice decision is enforced and recorded in Solidity.
              </h2>
              <p className="body-3 text-[#9B9B9B]">
                When liquidity thins or cross venue prices diverge, Vernier does not blindly dump or silently
                fail off chain. It emits an auditable SlicePaused event recording the exact precompile and
                CoinGecko metrics that triggered protection.
              </p>
            </div>

            <div className="p-4 rounded-3xl bg-[#1F1F1F] border border-[#313131] flex flex-col gap-3">
              {SAFEGUARD_PROOFS.map((row) => (
                <div
                  key={row.guard}
                  className="p-4 rounded-lg bg-[#181818] border border-[#313131] grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
                >
                  <div className="md:col-span-3 flex items-center gap-2">
                    <ShieldCheck size={18} weight="fill" className="text-white shrink-0" aria-hidden="true" />
                    <span className="body-4 text-white">{row.guard}</span>
                  </div>
                  <div className="md:col-span-4">
                    <span className="caption-4 font-mono text-[#9B9B9B]">{row.input}</span>
                  </div>
                  <div className="md:col-span-5">
                    <span className="body-6 text-white">{row.response}</span>
                  </div>
                </div>
              ))}
            </div>
          </ScrollReveal>
        </section>

        {/* 6. OBJECTION HANDLING FAQ (7 questions for institutional & technical scrutiny) */}
        <section id="faq" className="py-20 px-4 bg-[#000000]">
          <ScrollReveal className="mx-auto max-w-4xl flex flex-col gap-12">
            <div className="flex flex-col gap-4 max-w-[680px]">
              <span className="caption-3 font-mono text-[#9B9B9B] uppercase">Technical FAQ</span>
              <h2 className="heading-3 text-white">Questions from treasuries, desks, and auditors.</h2>
            </div>

            <div className="flex flex-col gap-4">
              {FAQS.map((faq) => (
                <article
                  key={faq.question}
                  className="p-6 rounded-2xl bg-[#181818] border border-[#313131] flex flex-col gap-3"
                >
                  <h3 className="title-2 text-white">{faq.question}</h3>
                  <p className="body-6 text-[#9B9B9B]">{faq.answer}</p>
                </article>
              ))}
            </div>
          </ScrollReveal>
        </section>

        {/* 7. RISK REVERSAL & FINAL CTA (Identical primary CTA to Hero per A2.12) */}
        <section className="py-20 px-4 bg-[#131209]">
          <ScrollReveal className="mx-auto max-w-4xl p-8 md:p-12 rounded-3xl bg-[#181818] border border-[#313131] flex flex-col items-start gap-6">
            <div className="inline-flex items-center gap-2 py-1 px-3 rounded-lg bg-[#272727]">
              <CheckCircle size={16} weight="fill" className="text-white" aria-hidden="true" />
              <span className="caption-1 text-white">
                Zero custody risk · Cancel mandate on chain in one click
              </span>
            </div>

            <h2 className="heading-3 text-white max-w-[680px]">
              Test sealed depth calibrated execution against live HyperCore books today.
            </h2>

            <p className="body-3 text-[#9B9B9B] max-w-[680px]">
              Run real compiled VernierEngine Solidity bytecode against live HyperCore L2 order books and
              signed CoinGecko regime attestations in the instant EVM devnet, or connect directly to Elysium
              Testnet and Mainnet.
            </p>

            <Link href="/desk" className="btn-primary">
              <span>Open execution desk</span>
              <ArrowUpRight size={18} weight="bold" aria-hidden="true" />
            </Link>
          </ScrollReveal>
        </section>
      </main>

      <Footer />
    </div>
  );
}
