<div align="center">

<img src="./public/vernier-banner.svg" alt="Vernier Protocol — Sealed Iceberg and Depth-Calibrated Execution for HyperCore on Elysium L2" width="100%" />

<br />

[![Live Application](https://img.shields.io/badge/Live_App-vernier--tools.pages.dev-FFFFFF?style=for-the-badge&labelColor=181818)](https://vernier-tools.pages.dev)
[![Execution Desk](https://img.shields.io/badge/Execution_Desk-%2Fdesk-FFFFFF?style=for-the-badge&labelColor=181818)](https://vernier-tools.pages.dev/desk)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.26_(viaIR)-9B9B9B?style=for-the-badge&labelColor=181818)](./contracts/VernierEngine.sol)
[![Elysium L2](https://img.shields.io/badge/Elysium_L2-99901_%7C_99801-9B9B9B?style=for-the-badge&labelColor=181818)](./scripts/deploy-elysium.ts)
[![Contract Tests](https://img.shields.io/badge/Adversarial_Tests-6%2F6_Passing-FFFFFF?style=for-the-badge&labelColor=181818)](./test/vernier.contracts.test.ts)

**Execute large HyperCore orders on Elysium L2 without moving the book, leaking parent order size, or surrendering custody.**

[Live Overview](https://vernier-tools.pages.dev) · [Interactive Execution Desk](https://vernier-tools.pages.dev/desk) · [Smart Contracts](./contracts) · [Adversarial Test Suite](./test/vernier.contracts.test.ts) · [MCP Endpoint](https://vernier-tools.pages.dev/api/mcp)

</div>

---

## Live Endpoints

| Surface | URL | Purpose |
| :--- | :--- | :--- |
| **Product Overview** | [`https://vernier-tools.pages.dev`](https://vernier-tools.pages.dev) | Live pre-trade walk-the-book vs. Vernier TCA benchmark and protocol documentation |
| **Execution Desk** | [`https://vernier-tools.pages.dev/desk`](https://vernier-tools.pages.dev/desk) | Interactive Solidity EVM execution terminal, 6-mode market stress lab, and Elysium wallet mode |
| **Market & TCA Feed** | [`https://vernier-tools.pages.dev/api/market`](https://vernier-tools.pages.dev/api/market?assetId=0&size=8500&isBuy=true) | Live HyperCore L2 ladder + CoinGecko cross-venue global VWAP + walk-the-book impact simulation |
| **Agent MCP Server** | [`https://vernier-tools.pages.dev/api/mcp`](https://vernier-tools.pages.dev/api/mcp) | JSON-RPC Model Context Protocol server exposing pre-trade TCA and sealed commitment tools |

---

## Why Vernier Exists

Delegated capital on Hyperliquid—**protocol buyback engines** (such as `$KNTQ` or ecosystem revenue buybacks), **DAO treasuries**, **vault operators**, and **scoped trading agents**—faces a three-way execution dilemma:

| Execution Path | Custody Risk | Parent Size Privacy | Depth & Spoof Awareness | Cross-Venue Squeeze Guard | Verifiable TCA Proof |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Single Market Order** | Self-custodial | Immediate sweep | Walks thin levels | Buys local wicks | Explorer fill only |
| **Off-Chain Python TWAP** | Requires key trust | Private | Opaque / unverified | Unverified | None |
| **Naive Public On-Chain TWAP** | Contract / agent | **Leaks remaining whale size** | **Vulnerable to 1-block spoofing** | Blind to CEX price | Basic events |
| **Vernier Sealed Iceberg** | **Zero custody transfer** | **`keccak256` hash commitment** | **3-block 100 ms `ArbSys` depth ring** | **EIP-712 CoinGecko guard** | **On-chain TCA receipt** |

---

## Closed-Loop Architecture on Elysium L2

Vernier combines **both** native Elysium HyperCore hooks (`EL1Read` and `ElysiumCoreWriter`), Arbitrum Orbit sub-second block semantics (`ArbSys`), and **EIP-712 signed CoinGecko market regime attestations**:

```mermaid
sequenceDiagram
    autonumber
    actor Trader as Treasury / Trader
    participant UI as Vernier Desk / MCP
    participant CG as CoinGecko Regime Signer
    participant VE as VernierEngine.sol (Elysium L2)
    participant EL1 as EL1Read Precompile (0x800)
    participant CW as ElysiumCoreWriter (0x801)
    participant HC as HyperCore L1 Book

    Trader->>CW: Authorize trade-only API agent (zero withdrawal right)
    Trader->>VE: bindTradeAgent(agent)
    UI->>UI: Compute sizeCommitment = keccak256(totalSize, salt, seed)
    Trader->>VE: createMandate(sizeCommitment, invariants)
    VE->>EL1: getOrderBook(assetId) + getUserPosition(trader)
    VE-->>Trader: Snapshot arrivalMid + t0 book ladder + ArbBlock ring[0]

    loop Each Calibrated Child Slice (100 ms Orbit Cadence)
        CG->>UI: Sign EIP-712 RegimeAttestation (Global VWAP, 24h Vol, OHLC Vol)
        UI->>VE: executeSlice(mandateId, sliceCap, regime, sig)
        VE->>EL1: getOrderBook(assetId) [check monotonic hcBlock & ms lag]
        VE->>VE: Verify EIP-712 CoinGecko dislocation & 3-block min(depth)
        alt Toxic Market (Squeeze / Thin Book / Stale Data)
            VE-->>UI: Emit SlicePaused(REASON) on-chain (zero toxic fill)
        else Healthy Microstructure
            VE->>CW: submitOrderIntent(Limit IOC, childSize, marginalLimitPx)
            CW->>HC: Execute via user trade-only agent
            CW->>VE: onCoreWriterCallback(intentId, filledSize, avgFillPx)
            VE-->>UI: Emit CallbackReconciled (update running VWAP)
        end
    end

    Trader->>VE: revealAndCompleteMandate(totalSize, salt, seed)
    VE-->>Trader: Verify keccak256 commitment & seal immutable TCA receipt
```

---

## Five On-Chain Microstructure Invariants

Every safeguard executes inside Solidity (`VernierEngine.sol` + `VernierRegimeVerifier.sol`) and is covered by adversarial EVM tests:

1. **Commit-Reveal Iceberg Privacy (`sizeCommitment`)**
   - `createMandate()` never accepts plaintext `totalSize` on-chain. Only `keccak256(abi.encode(totalSizeE8, salt, scheduleSeed))` is stored, hiding whether 1 slice or 200 slices remain until `revealAndCompleteMandate()` proves 100% completion.
2. **Sub-Second 3-Block Anti-Spoofing Persistence (`ArbSys` + `EL1Read`)**
   - Because multiple 100 ms Elysium blocks share the same integer EVM `block.timestamp`, Vernier keys its 3-slot depth ring buffer off `ArbSys(0x64).arbBlockNumber()`.
   - Child slices are sized against `min(depth_t0, depth_t1, depth_t2)` across distinct 100 ms blocks, neutralizing flashed fake walls across the 150–350 ms async execution window.
3. **EIP-712 CoinGecko Cross-Venue Dislocation Circuit Breaker**
   - `VernierRegimeVerifier.sol` recovers the ECDSA signer on-chain (enforcing EIP-2 low-`s` malleability bounds) over CoinGecko aggregated CEX tickers (`globalVwapE8`), 24h USD volume, and intraday OHLC realized volatility.
   - If HyperCore `EL1Read` mid diverges unfavorably from global CEX VWAP beyond `maxCrossVenueDislocationBps`, the contract pauses aggressive taking and logs `SlicePaused(COINGECKO_DISLOCATION)` on-chain.
4. **Nonce-Keyed `IN_FLIGHT` Lock & Idempotent Callbacks**
   - Emitting an order intent transitions the mandate to `IN_FLIGHT`, preventing overlapping double-fills across rapid 100 ms blocks. Duplicate keeper callbacks emit `DuplicateCallbackIgnored` without reverting or double-counting volume.
5. **Self-Healing Callback Recovery via `EL1Read` Position Delta**
   - If an asynchronous keeper callback stalls past `callbackTimeoutArbBlocks`, `reconcileStuckIntentViaEL1Read()` queries `EL1Read.getUserPosition(trader, assetId)` directly to infer any settled HyperCore fill delta and safely unlock the mandate.

---

## Interface Walkthrough (`/desk`)

The interactive execution workspace at [`vernier-tools.pages.dev/desk`](https://vernier-tools.pages.dev/desk) runs **real compiled Solidity 0.8.26 bytecode** inside an in-browser Cancun EVM runtime alongside direct wallet switching for **Elysium Testnet (`99801`)** and **Elysium Mainnet (`99901`)**:

- **Panel 1 — Sealed Mandate Ticket:** Bind your non-custodial HyperCore trade-only agent, pick `HYPE`, `BTC`, `ETH`, or `SOL`, preview live walk-the-book market sweep cost vs. Vernier depth-sliced savings, and commit a `keccak256` sealed mandate.
- **Panel 2 — `EL1Read` L2 Ladder & CoinGecko Regime:** Inspect live top-5 bid/ask ladders, spread and sequencer freshness lag (`ms`), the 3-slot `ArbSys` depth persistence ring, and live CoinGecko exchange tickers (Binance, Bybit, Coinbase, OKX).
- **Panel 3 — Stress Lab & Verifiable TCA Receipt:** Inject 6 adversarial market conditions (*Normal live market*, *150 ms $1.5M spoof wall*, *HyperCore +48 bps local squeeze*, *Liquidity vacuum*, *9.5s stale sequencer lag*, and *Dropped keeper callback*) and inspect every EVM transaction hash, gas cost, and final implementation-shortfall TCA proof.

---

## CoinGecko + `EL1Read` MCP Server

AI agents and treasury automation clients can query [`https://vernier-tools.pages.dev/api/mcp`](https://vernier-tools.pages.dev/api/mcp) via standard JSON-RPC 2.0:

```bash
curl -s -X POST https://vernier-tools.pages.dev/api/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "vernier_simulate_pretrade_tca",
      "arguments": {
        "symbol": "HYPE",
        "side": "buy",
        "totalSize": 8500,
        "maxDepthParticipationBps": 2500,
        "maxDislocationBps": 28
      }
    }
  }'
```

**Exposed MCP Tools:**
- `vernier_simulate_pretrade_tca` — Computes market sweep impact vs. Vernier depth-calibrated execution from live HyperCore L2 depth and CoinGecko global volume.
- `vernier_get_cross_venue_regime` — Returns live CoinGecko cross-venue VWAP, 24h global volume, and OHLC realized volatility paired with HyperCore mid and spread.
- `vernier_prepare_sealed_commitment` — Generates cryptographically salted `(totalSizeE8, salt, scheduleSeed, sizeCommitment)` tuples for `VernierEngine.createMandate`.

---

## Repository Layout

```text
vernier/
├── contracts/
│   ├── VernierEngine.sol               # Core sealed-iceberg execution & TCA engine
│   ├── VernierRegimeVerifier.sol       # EIP-712 CoinGecko cross-venue regime verifier
│   ├── interfaces/                     # IEL1Read, IElysiumCoreWriter, IArbSys
│   └── mocks/                          # System-address EVM harnesses (0x64, 0x800, 0x801)
├── functions/
│   └── api/                            # Cloudflare Pages Edge Functions (/api/market, /api/mcp)
├── scripts/
│   ├── compile-contracts.ts            # solc 0.8.26 (viaIR) compiler -> src/generated/contracts.json
│   ├── deploy-elysium.ts               # Viem deployer for Elysium Testnet (99801) & Mainnet (99901)
│   └── verify-e2e.ts                   # Full-stack HTTP, MCP, and Solidity EVM smoke verifier
├── src/
│   ├── app/                            # Next.js routes (/, /desk, /privacy, /terms, /api/*)
│   ├── components/                     # ExecutionDesk, HeroTcaWidget, TaglineReveal, Navbar
│   └── lib/                            # EVM runtime, HyperCore & CoinGecko feeds, EIP-712 signer, TCA
└── test/
    └── vernier.contracts.test.ts       # 6 adversarial Solidity EVM security & TCA tests
```

---

## Local Development & Testing

```bash
# 1. Install dependencies
npm install

# 2. Compile Solidity 0.8.26 smart contracts
npm run compile:contracts

# 3. Run adversarial Solidity EVM contract tests (6/6 passing)
npm run test:contracts

# 4. Launch local development server at http://localhost:3000
npm run dev
```

### Deploy Smart Contracts to Elysium L2

```bash
# Elysium Testnet (Chain ID 99801 — https://testnet-rpc.elysium.kinetiq.xyz)
DEPLOYER_PRIVATE_KEY=0x... npm run deploy:elysium -- testnet

# Elysium Mainnet (Chain ID 99901 — https://rpc.elysium.kinetiq.xyz)
DEPLOYER_PRIVATE_KEY=0x... npm run deploy:elysium -- mainnet
```

---

## Network Reference

| Network | Chain ID | Gas Token | RPC Endpoint | Explorer |
| :--- | :---: | :---: | :--- | :--- |
| **Elysium Mainnet** | `99901` | `HYPE` | `https://rpc.elysium.kinetiq.xyz` | [`elysium.kinetiq.xyz/explorer`](https://elysium.kinetiq.xyz/explorer) |
| **Elysium Testnet** | `99801` | `HYPE` | `https://testnet-rpc.elysium.kinetiq.xyz` | [`elysium.kinetiq.xyz/testnet-explorer`](https://elysium.kinetiq.xyz/testnet-explorer) |
