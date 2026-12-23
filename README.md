<div align="center">

<img src="./public/vernier-banner.svg" alt="Vernier Protocol — Sealed Iceberg and Depth-Calibrated Execution for HyperCore on Elysium L2" width="100%" />

<br />

[![Status](https://img.shields.io/badge/Status-Pre--Window_Prototype_(Dec_2026)-F59E0B?style=for-the-badge&labelColor=0C1017)](https://github.com/gifarz/vernier)
[![License](https://img.shields.io/badge/License-MIT-FFFFFF?style=for-the-badge&labelColor=0C1017)](./LICENSE)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.26_(viaIR)-60A5FA?style=for-the-badge&labelColor=0C1017)](./contracts/VernierEngine.sol)
[![Contract Tests](https://img.shields.io/badge/Tests-13%2F13_Passing-22C55E?style=for-the-badge&labelColor=0C1017)](./test/vernier.contracts.test.ts)
[![Interactive Demo](https://img.shields.io/badge/Demo-vernier--tools.pages.dev-2563EB?style=for-the-badge&labelColor=0C1017)](https://vernier-tools.pages.dev)

**Verifiable delegated execution for HyperCore on Elysium L2 — sealed mandates, sub-second anti-spoofing persistence, and cross-venue risk guards.**

[Interactive Sandbox](https://vernier-tools.pages.dev/desk) · [Guided UI Tour](https://vernier-tools.pages.dev/desk?tour=1) · [Smart Contracts](./contracts) · [Adapter Interfaces](./contracts/interfaces) · [Elysium Probe Script](./scripts/probe-elysium.ts) · [Async Keeper](./scripts/keeper.ts)

</div>

---

> ### Pre-Window Prototype Disclosure (Important)
> This repository (`v0.1-prewindow-prototype`, authored **December 23, 2026**) is a **pre-window architecture prototype and interactive simulation** built ahead of the **Elysium Precompiles Hackathon build window (Jan 21 – Feb 4, 2027)**.
>
> **What is real right now vs. simulated (verified Dec 23, 2026):**
> - **Real:** Compiled Solidity `0.8.26` contracts (`VernierEngine` with contract-enforced `maxCumulativeSizeE8` hard cap, `VernierRegimeVerifier`, engine-gated `CoreWriterExecutionAdapter` with one-time `setEngine`, and `EL1ReadBookAdapter`), 13/13 tests (9 Solidity EVM adversarial/deploy tests + 4 async keeper unit tests), live Hyperliquid WebSocket prices/candles/L2 books (`wss://api.hyperliquid.xyz/ws` + `/info`), and live Elysium RPC probe (`scripts/probe-elysium.ts`).
> - **Not yet active on-chain (blocked on ArbOS upgrade):** Probing live Elysium RPCs on Dec 23, 2026 shows:
>   - **Elysium Testnet (`99801`):** `ArbSys(0x64).arbBlockNumber()` is **live** (`0x2416b59`). Addresses `0x800..0x812` return sentinel bytecode `0xfe` and revert with `EL1ReadUnavailable(2)` (`0xf879cf5f...2`).
>   - **Elysium Mainnet (`99901`):** `ArbSys(0x64).arbBlockNumber()` is **live** (`0x1c930ef`). Addresses `0x800`/`0x801` currently have empty code (`0x`).
> - **Simulated in the web UI (`/desk`):** The interactive desk executes real compiled Solidity bytecode inside a **local in-browser Cancun EVM sandbox** (`@ethereumjs/evm`) with mocked system harnesses (`0x64`, `0x800`, `0x801`) and an ephemeral session-only EIP-712 signer. Clicking `99801` / `99901` connects your wallet and probes `0x800` live — it does **not** send fake transactions to Elysium until the official precompile ABIs and contracts are deployed during the build window.
> - **CoinGecko source honesty:** `/api/market` returns `source: "coingecko_live"` when CoinGecko responds cleanly (or with `COINGECKO_API_KEY` set), and explicitly falls back to `source: "calibrated_mirror"` when rate-limited on shared Cloudflare Worker egress IPs. Volatility method is reported explicitly per response (`coingecko_ohlc_log_returns`, `24h_abs_change_estimate`, or `mirror_fallback`).

---

## Core Thesis: Verifiable Delegated Execution

Native exchanges already offer basic TWAP and iceberg orders for solo traders. Vernier targets **delegated, multi-stakeholder capital** — **protocol buyback engines** (such as `$KNTQ` or launchpad fee buybacks), **DAO treasuries**, **vault operators**, and **scoped AI agents** — where an opaque off-chain Python script requires blind trust.

| Execution Path | Custody Risk | Parent Size Privacy | Anti-Spoof Persistence | Cross-Venue Squeeze Guard | On-Chain TCA Proof |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Single Market Order** | Self-custodial | Immediate sweep | Walks thin levels | Buys local wicks | Explorer fill only |
| **Off-Chain Python TWAP** | Key trust required | Private | Unverified off-chain | Unverified off-chain | None |
| **Naive Public On-Chain TWAP** | Contract / agent | Leaks remaining size | Vulnerable to 1-block spoof | Blind to global CEX VWAP | Basic events |
| **Vernier Sealed Iceberg** | Trade-only agent | `keccak256` hash commitment | 3-block `ArbSys` depth ring | EIP-712 CoinGecko guard | Revealable TCA receipt |

---

## Pluggable Adapter Architecture

Because official Elysium `EL1Read` and `ElysiumCoreWriter` ABIs and addresses are still rolling out via ArbOS upgrade (and testnet `0x800..0x812` sentinels indicate a HyperEVM-style multi-address layout), `VernierEngine.sol` **never hardcodes precompile ABIs or addresses**.

```text
VernierEngine.sol (immutable mandate, maxCumulativeSizeE8 cap, 3-block ring, commit-reveal, TCA math)
   ├── IVernierBookAdapter       ──► EL1ReadBookAdapter.sol          ──► Official EL1Read (post-ArbOS)
   ├── IVernierExecutionAdapter  ──► CoreWriterExecutionAdapter.sol  ──► Official ElysiumCoreWriter (engine-gated, 1x setEngine)
   └── VernierRegimeVerifier.sol ──► EIP-712 CoinGecko Attestation Signer (server-only env key)
```

> **Adapter Compatibility Caveat:** The adapter seam isolates `VernierEngine` from changing precompile addresses and most ABI details, but the current adapters still reflect speculative `IEL1Read` / `IElysiumCoreWriter` structs. When Kinetiq publishes the official ArbOS ABI, verify callback registration, escrow/prefunding requirements, return shapes, and async intent semantics directly against Elysium testnet before production deployment.

---

## Repository Structure

```text
vernier/
├── LICENSE                                  # MIT License
├── contracts/
│   ├── VernierEngine.sol                    # Core sealed-iceberg execution & TCA engine
│   ├── VernierRegimeVerifier.sol            # EIP-712 CoinGecko cross-venue regime verifier
│   ├── adapters/
│   │   ├── EL1ReadBookAdapter.sol           # Pluggable EL1Read adapter
│   │   └── CoreWriterExecutionAdapter.sol   # Pluggable ElysiumCoreWriter + callback relay
│   ├── interfaces/                          # IVernierBookAdapter, IVernierExecutionAdapter, IEL1Read, IElysiumCoreWriter, IArbSys
│   └── mocks/                               # Local EVM sandbox harnesses (0x64, 0x800, 0x801)
├── functions/api/
│   ├── market.ts                            # Edge market + walk-the-book TCA endpoint
│   ├── mcp.ts                               # JSON-RPC MCP server
│   └── regime.ts                            # Server-side EIP-712 CoinGecko signer (env-secret gated)
├── scripts/
│   ├── probe-elysium.ts                     # Live RPC probe for ArbSys(0x64) & 0x800..0x812
│   ├── keeper.ts                            # Standalone multi-block async keeper & self-heal loop
│   ├── compile-contracts.ts                 # solc 0.8.26 (viaIR) -> src/generated/contracts.json
│   ├── deploy-elysium.ts                    # Deploys adapters + verifier + engine + wires callback relay
│   ├── build-pages.ts                       # Cloudflare Pages static export + Edge Functions bundler
│   └── verify-e2e.ts                        # Local HTTP / MCP / EVM end-to-end smoke check
├── src/                                     # Next.js 15 UI, live Hyperliquid WS hook, TradingView charts, tour
└── test/vernier.contracts.test.ts           # 7 adversarial Solidity EVM tests (incl. adapter wiring)
```

---

## Commands

```bash
# Install dependencies
npm install

# Probe live Elysium Testnet (99801) and Mainnet (99901) precompiles
npm run probe:elysium

# Compile Solidity 0.8.26 smart contracts (viaIR)
npm run compile:contracts

# Run all 13 tests (9 Solidity EVM contract tests + 4 async keeper unit tests)
npm run test:contracts

# Launch local web app
npm run dev

# Build & deploy static export + Cloudflare Pages Edge Functions
npm run build:pages

# Deploy adapter suite + VernierEngine (once precompiles activate & wallet is funded)
DEPLOYER_PRIVATE_KEY=0x... REGIME_SIGNER_ADDRESS=0x... EL1_READ_ADDRESS=0x... CORE_WRITER_ADDRESS=0x... \
  npm run deploy:elysium -- testnet

# Run standalone multi-block async keeper against deployed contracts
KEEPER_PRIVATE_KEY=0x... REGIME_SIGNER_PRIVATE_KEY=0x... \
  VERNIER_ENGINE_ADDRESS=0x... VERNIER_VERIFIER_ADDRESS=0x... \
  COINGECKO_API_KEY=... \
  npm run keeper:elysium -- testnet 1
```

---

## Server-Side Secrets (`.env` / Cloudflare Pages)

Never commit private keys or API keys. Configure strictly via environment secrets:

- `COINGECKO_API_KEY` — CoinGecko Demo/Analyst key for reliable live `coingecko_live` responses on shared edge egress IPs.
- `REGIME_SIGNER_PRIVATE_KEY` — Server-only EIP-712 signer used by `functions/api/regime.ts` and `scripts/keeper.ts`. (In the browser sandbox, a random ephemeral key is generated per session and never persisted.)
- `KEEPER_PRIVATE_KEY` / `DEPLOYER_PRIVATE_KEY` — Used only by CLI scripts (`scripts/keeper.ts`, `scripts/deploy-elysium.ts`).

---

## Build-Window Roadmap (`Jan 21 – Feb 4, 2027`)

1. Swap `EL1ReadBookAdapter` and `CoreWriterExecutionAdapter` to Kinetiq’s official published precompile ABIs and addresses.
2. Deploy and verify `VernierRegimeVerifier`, both adapters, and `VernierEngine` on Elysium Testnet (`99801`) and Mainnet (`99901`).
3. Run fresh build-window commits executing a **live end-to-end keeper loop** with real explorer transaction hashes for:
   - Normal market fill (CoinGecko regime scales slice size)
   - CoinGecko cross-venue dislocation (`SlicePaused(COINGECKO_DISLOCATION)`)
   - Thin-book refusal + reveal + on-chain TCA receipt.
4. Record a focused 3-minute proof demo linking every claim directly to on-chain transactions.

---

## License

Released under the [MIT License](./LICENSE).
