"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowsClockwise,
  CheckCircle,
  Compass,
  Cube,
  Eye,
  EyeSlash,
  FirstAidKit,
  Flashlight,
  GlobeHemisphereWest,
  Lightning,
  LockKey,
  PauseCircle,
  Play,
  Prohibit,
  ShieldCheck,
  Wallet,
  WarningCircle
} from "@phosphor-icons/react";
import { encodeAbiParameters, keccak256, parseAbiParameters, toHex } from "viem";
import {
  elysiumMainnet,
  elysiumTestnet,
  getAssetById,
  SUPPORTED_ASSETS,
  toE8
} from "@/lib/chains";
import type { AnomalyScenario } from "@/lib/market-data";
import { executeClientEvmAction, readClientEvmState } from "@/lib/evm/client-controller";
import type { DevnetStateResponse } from "@/lib/evm/types";
import { simulatePreTradeTca } from "@/lib/tca";
import { type ChartInterval, useLiveMarket } from "@/lib/useLiveMarket";
import { LiveCharts } from "@/components/LiveCharts";
import { type TourStep, VernierTour } from "@/components/VernierTour";

type ExecutionTarget = "devnet_vm" | "elysium_testnet" | "elysium_mainnet";

interface SealedSecret {
  mandateId?: number;
  totalSize: number;
  salt: `0x${string}`;
  scheduleSeed: `0x${string}`;
  commitment: `0x${string}`;
}

const SCENARIO_OPTIONS: Array<{
  id: AnomalyScenario;
  label: string;
  description: string;
}> = [
  {
    id: "normal",
    label: "Normal live market",
    description: "Healthy HyperCore L2 depth and aligned CoinGecko global CEX pricing."
  },
  {
    id: "spoof_wall",
    label: "150 ms spoof wall ($1.5M fake depth)",
    description: "Flashes a 1 block wall in the simulated EL1Read harness. Vernier clamps size to 3 block persisted minimum."
  },
  {
    id: "hypercore_squeeze",
    label: "HyperCore local squeeze (+48 bps)",
    description: "Local book spikes above CoinGecko global VWAP. Trips EIP 712 dislocation pause."
  },
  {
    id: "thin_vacuum",
    label: "Liquidity vacuum (thin book)",
    description: "Visible depth drops 96% and spread widens. Trips SlicePaused on chain."
  },
  {
    id: "stale_sequencer",
    label: "Stale EL1Read harness (9.5s lag)",
    description: "Simulates sequencer feed delay exceeding maxSequencerLagMs."
  },
  {
    id: "callback_delay",
    label: "Dropped keeper callback",
    description: "Leaves intent IN_FLIGHT so you can self heal via simulated EL1Read position delta."
  }
];

const DESK_TOUR_STEPS: TourStep[] = [
  {
    id: "ticker",
    target: "live-ticker",
    tag: "STEP 01 · LIVE PRICES",
    title: "Real time HyperCore market stream",
    description:
      "Every price in this ticker streams directly over Hyperliquid WebSocket (allMids) with live 24 hour change, funding rate, and open interest. Switch between HYPE, BTC, ETH, and SOL anytime.",
    tip: "Click any market pill to retarget both the live chart and VernierEngine."
  },
  {
    id: "charts",
    target: "live-charts",
    tag: "STEP 02 · CHARTS",
    title: "Live candles, depth ladder, and slippage curve",
    description:
      "Inspect real time HyperCore OHLCV candlesticks overlaid with CoinGecko Global VWAP, your Arrival Mid, Max Slippage Guard, and Achieved Fill VWAP. Toggle Depth ladder to visualize live liquidity walls or Slippage curve to compare market sweep vs Vernier iceberg impact.",
    tip: "Click Tape on the top right of the chart to stream live HyperCore prints."
  },
  {
    id: "ticket",
    target: "mandate-ticket",
    tag: "STEP 03 · SEALED COMMIT",
    title: "Commit a sealed iceberg mandate",
    description:
      "Your funds never leave HyperCore — Vernier binds a restricted trade only API agent. Total parent size is hashed locally with a random salt into a keccak256 commitment so searchers on Elysium cannot front run remaining size.",
    tip: "Click Commit sealed mandate on chain to run real Solidity 0.8.26 bytecode."
  },
  {
    id: "book",
    target: "el1read-book",
    tag: "STEP 04 · ADAPTER",
    title: "Live Hyperliquid book and 3 block anti spoof ring",
    description:
      "The desk streams Hyperliquid's public L2 book while feeding a simulated EL1Read harness in the local EVM sandbox. Vernier samples depth across distinct 100 ms ArbSys blocks and clamps each child order to the minimum persisted depth.",
    tip: "Use + Sample 100 ms block to populate consecutive ring slots manually."
  },
  {
    id: "coingecko",
    target: "coingecko-regime",
    tag: "STEP 05 · COINGECKO",
    title: "EIP 712 CoinGecko cross venue circuit breaker",
    description:
      "EL1Read sees only HyperCore. VernierRegimeVerifier.sol verifies signed CoinGecko global VWAP and realized volatility on chain so local HyperCore squeezes automatically pause aggressive fills.",
    tip: "Switch the Stress lab to HyperCore local squeeze (+48 bps) to watch this trip live."
  },
  {
    id: "stress",
    target: "stress-lab",
    tag: "STEP 06 · STRESS LAB",
    title: "Inject 6 adversarial market anomalies",
    description:
      "Test how Vernier protects delegated capital during a $1.5M spoof wall, a +48 bps cross venue squeeze, a thin liquidity vacuum, a 9.5 second stale sequencer feed, or a dropped keeper callback.",
    tip: "Every paused slice emits an auditable SlicePaused event inside the EVM log."
  },
  {
    id: "execution",
    target: "execution-controls",
    tag: "STEP 07 · TCA PROOF",
    title: "Execute slices, self heal, and reveal TCA receipt",
    description:
      "Run calibrated child orders one by one or auto finish in normal markets. Once filled, reveal your salt and seed to verify the keccak256 commitment on chain and inspect slippage saved vs a single market sweep.",
    tip: "Use Arrow keys or Esc anytime to navigate or close this tour."
  }
];

function shortHex(hex: string, lead = 6, tail = 4): string {
  if (!hex || hex.length <= lead + tail + 2) return hex;
  return `${hex.slice(0, lead + 2)}...${hex.slice(-tail)}`;
}

function fmtPx(px: number, dec: number): string {
  return px.toLocaleString(undefined, {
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

export function ExecutionDesk() {
  const searchParams = useSearchParams();

  const [targetMode, setTargetMode] = useState<ExecutionTarget>("devnet_vm");
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);

  const [assetId, setAssetId] = useState<number>(0);
  const [chartInterval, setChartInterval] = useState<ChartInterval>("5m");
  const [isBuy, setIsBuy] = useState<boolean>(true);
  const [totalSizeInput, setTotalSizeInput] = useState<string>(
    String(SUPPORTED_ASSETS[0].defaultMandateSize)
  );
  const [maxSlippageBps, setMaxSlippageBps] = useState<string>("45");
  const [maxDepthSharePct, setMaxDepthSharePct] = useState<string>("25");
  const [maxDislocationBps, setMaxDislocationBps] = useState<string>("28");
  const [maxSpreadBps, setMaxSpreadBps] = useState<string>("25");

  const [scenario, setScenario] = useState<AnomalyScenario>("normal");
  const [state, setState] = useState<DevnetStateResponse | null>(null);
  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Interactive Spotlight UI Tour state
  const [tourOpen, setTourOpen] = useState<boolean>(false);
  const [showTourPrompt, setShowTourPrompt] = useState<boolean>(false);
  const [bookPanelTab, setBookPanelTab] = useState<"book" | "trades">("book");

  // Client-side sealed iceberg secret (never sent to chain until revealAndCompleteMandate)
  const [draftSalt, setDraftSalt] = useState<`0x${string}`>(() =>
    keccak256(toHex("vernier-initial-salt-seed-01"))
  );
  const [draftScheduleSeed, setDraftScheduleSeed] = useState<`0x${string}`>(() =>
    keccak256(toHex("vernier-initial-schedule-seed-01"))
  );
  const [activeSecret, setActiveSecret] = useState<SealedSecret | null>(null);

  const selectedAsset = useMemo(() => getAssetById(assetId), [assetId]);

  // Real-time WebSocket stream for live prices, candles, L2 ladder, and trade tape!
  const liveMarket = useLiveMarket(assetId, chartInterval);

  useEffect(() => {
    setDraftSalt(keccak256(toHex(`vernier-salt-${Date.now()}-${Math.random()}`)));
    setDraftScheduleSeed(keccak256(toHex(`vernier-seed-${Date.now()}-${Math.random()}`)));
  }, []);

  // Auto-open tour if `?tour=1` query param is present; otherwise gently offer on first visit
  useEffect(() => {
    if (searchParams.get("tour") === "1") {
      setTourOpen(true);
      setShowTourPrompt(false);
      return;
    }
    try {
      const seen = window.localStorage.getItem("vernier_desk_tour_seen");
      if (!seen) setShowTourPrompt(true);
    } catch {
      // Ignore storage access errors
    }
  }, [searchParams]);

  const handleCloseTour = () => {
    setTourOpen(false);
    setShowTourPrompt(false);
    try {
      window.localStorage.setItem("vernier_desk_tour_seen", "1");
    } catch {
      // Ignore
    }
  };

  const parsedSize = Number(totalSizeInput);
  const validSize = Number.isFinite(parsedSize) && parsedSize > 0;

  const draftCommitment = useMemo(() => {
    const cleanSize = validSize ? parsedSize : selectedAsset.defaultMandateSize;
    return keccak256(
      encodeAbiParameters(parseAbiParameters("uint256, bytes32, bytes32"), [
        toE8(cleanSize),
        draftSalt,
        draftScheduleSeed
      ])
    );
  }, [parsedSize, validSize, selectedAsset.defaultMandateSize, draftSalt, draftScheduleSeed]);

  const fetchDevnetState = useCallback(
    async (nextAssetId = assetId, nextScenario = scenario, nextIsBuy = isBuy) => {
      try {
        const snapshot = await readClientEvmState({
          assetId: nextAssetId,
          scenario: nextScenario,
          isBuy: nextIsBuy
        });
        setState(snapshot);
      } catch (err: any) {
        setErrorBanner(err?.message ?? "Unable to initialize the Vernier Solidity EVM runtime.");
      } finally {
        setLoadingInitial(false);
      }
    },
    [assetId, scenario, isBuy]
  );

  useEffect(() => {
    fetchDevnetState(assetId, scenario, isBuy);
  }, [assetId, scenario, isBuy, fetchDevnetState]);

  // Merge real-time WebSocket L2 book into display when scenario === "normal"
  const displayedBook = useMemo(() => {
    if (!state) return null;
    if (scenario === "normal" && liveMarket.liveBook && liveMarket.liveBook.symbol === selectedAsset.hyperliquidCoin) {
      return {
        ...state.book,
        midPrice: liveMarket.liveBook.midPrice,
        spreadBps: liveMarket.liveBook.spreadBps,
        hcTimestampMs: liveMarket.liveBook.hcTimestampMs,
        bids: liveMarket.liveBook.bids,
        asks: liveMarket.liveBook.asks,
        fullBids: liveMarket.liveBook.fullBids,
        fullAsks: liveMarket.liveBook.fullAsks,
        source: "hyperliquid_live" as const
      };
    }
    return state.book;
  }, [state, scenario, liveMarket.liveBook, selectedAsset.hyperliquidCoin]);

  const preTradeTca = useMemo(() => {
    if (!state || !displayedBook) return null;
    const size = validSize ? parsedSize : selectedAsset.defaultMandateSize;
    return simulatePreTradeTca({
      book: displayedBook,
      regime: state.regime,
      isBuy,
      totalSize: size,
      maxSlippageBps: Math.max(5, Number(maxSlippageBps) || 45),
      maxDepthParticipationBps: Math.max(100, Math.round((Number(maxDepthSharePct) || 25) * 100)),
      maxSpreadBps: Math.max(2, Number(maxSpreadBps) || 25),
      maxCrossVenueDislocationBps: Math.max(5, Number(maxDislocationBps) || 28)
    });
  }, [
    state,
    displayedBook,
    validSize,
    parsedSize,
    selectedAsset.defaultMandateSize,
    isBuy,
    maxSlippageBps,
    maxDepthSharePct,
    maxSpreadBps,
    maxDislocationBps
  ]);

  const handleAssetChange = (newAssetId: number) => {
    const nextAsset = getAssetById(newAssetId);
    setAssetId(newAssetId);
    setTotalSizeInput(String(nextAsset.defaultMandateSize));
    setErrorBanner(null);
  };

  const connectElysiumWallet = async (target: "elysium_testnet" | "elysium_mainnet") => {
    setErrorBanner(null);
    setStatusMessage(null);
    const eth = typeof window !== "undefined" ? (window as any).ethereum : undefined;
    if (!eth) {
      setErrorBanner(
        "No injected EVM wallet detected in this browser. Use Instant EVM devnet mode or open with Rabby or MetaMask."
      );
      return;
    }

    const chain = target === "elysium_mainnet" ? elysiumMainnet : elysiumTestnet;
    const chainHex = `0x${chain.id.toString(16)}`;

    try {
      const accounts: string[] = await eth.request({ method: "eth_requestAccounts" });
      try {
        await eth.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: chainHex }]
        });
      } catch (switchErr: any) {
        if (switchErr?.code === 4902) {
          await eth.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: chainHex,
                chainName: chain.name,
                nativeCurrency: chain.nativeCurrency,
                rpcUrls: [chain.rpcUrls.default.http[0]],
                blockExplorerUrls: [chain.blockExplorers.default.url]
              }
            ]
          });
        } else {
          throw switchErr;
        }
      }
      setWalletAddress(accounts[0] ?? null);
      setWalletChainId(chain.id);
      setTargetMode(target);

      // Honestly probe live Elysium precompile availability on the selected RPC
      let precompileStatus = "Precompile probe unavailable.";
      try {
        const probeRes = await fetch(chain.rpcUrls.default.http[0], {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_call",
            params: [{ to: "0x0000000000000000000000000000000000000800", data: "0x" }, "latest"]
          })
        });
        const probeJson = await probeRes.json();
        if (probeJson?.error?.message) {
          precompileStatus = `Live 0x800 probe returned: ${probeJson.error.message}. Actions below still execute in the local EVM sandbox until official EL1Read ABI & adapter are deployed.`;
        } else if (probeJson?.result === "0x") {
          precompileStatus =
            "Live 0x800 has no active code on this network yet. Actions below still execute in the local EVM sandbox until ArbOS precompiles activate.";
        } else {
          precompileStatus =
            "Live precompile responded. Configure deployed VernierEngine address after Jan 21 to send live wallet transactions.";
        }
      } catch {
        precompileStatus =
          "Could not probe 0x800 from browser. Actions below execute in the local EVM sandbox.";
      }

      setStatusMessage(`Wallet ${shortHex(accounts[0] ?? "")} connected to ${chain.name} (${chain.id}). ${precompileStatus}`);
    } catch (err: any) {
      setErrorBanner(err?.message ?? "Wallet connection or network switch was declined.");
    }
  };

  const dispatchAction = async (action: string, payload: Record<string, any> = {}) => {
    setBusyAction(action);
    setErrorBanner(null);
    setStatusMessage(null);
    try {
      const result = await executeClientEvmAction(action, {
        assetId,
        scenario,
        isBuy,
        ...payload
      });
      setState(result.state);
      if (result.message) {
        setStatusMessage(result.message);
      }
      return result.state;
    } catch (err: any) {
      setErrorBanner(err?.message ?? "Execution request reverted inside VernierEngine.");
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateMandate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validSize || parsedSize <= 0) {
      setErrorBanner("Enter a positive parent order size before committing a mandate.");
      return;
    }
    const slip = Number(maxSlippageBps);
    const depthPct = Number(maxDepthSharePct);
    const disloc = Number(maxDislocationBps);
    const spread = Number(maxSpreadBps);

    if (!Number.isFinite(slip) || slip < 5 || slip > 1500) {
      setErrorBanner("Maximum slippage must sit between 5 bps and 1500 bps.");
      return;
    }
    if (!Number.isFinite(depthPct) || depthPct < 2 || depthPct > 100) {
      setErrorBanner("Depth participation must sit between 2% and 100%.");
      return;
    }

    const nextSalt = keccak256(toHex(`vernier-salt-${Date.now()}-${Math.random()}`));
    const nextSeed = keccak256(toHex(`vernier-seed-${Date.now()}-${Math.random()}`));
    const commitment = keccak256(
      encodeAbiParameters(parseAbiParameters("uint256, bytes32, bytes32"), [
        toE8(parsedSize),
        nextSalt,
        nextSeed
      ])
    );

    const minSlice = Math.max(parsedSize * 0.03, selectedAsset.defaultMinSlice * 0.25);
    const maxSlice = Math.max(minSlice * 1.5, parsedSize * 0.38);
    // Public hard ceiling hides exact sealed size while enforcing an unbreakable contract overshoot bound
    const maxCumulativeSize = Number((parsedSize * 1.25).toFixed(6));

    const updated = await dispatchAction("create_mandate", {
      assetId,
      isBuy,
      sizeCommitment: commitment,
      maxSlippageBps: Math.round(slip),
      maxDepthParticipationBps: Math.round(depthPct * 100),
      maxSpreadBps: Math.round(spread),
      maxCrossVenueDislocationBps: Math.round(disloc),
      minSliceSize: minSlice,
      maxSliceSize: maxSlice,
      maxCumulativeSize
    });

    if (updated?.activeMandate) {
      setDraftSalt(nextSalt);
      setDraftScheduleSeed(nextSeed);
      setActiveSecret({
        mandateId: updated.activeMandate.mandateId,
        totalSize: parsedSize,
        salt: nextSalt,
        scheduleSeed: nextSeed,
        commitment
      });
    }
  };

  const activeMandate = state?.activeMandate ?? null;

  const remainingCommittedSize = useMemo(() => {
    if (!activeMandate) return 0;
    const target =
      activeSecret && activeSecret.mandateId === activeMandate.mandateId
        ? activeSecret.totalSize
        : activeMandate.revealedTotalSize > 0
          ? activeMandate.revealedTotalSize
          : validSize
            ? parsedSize
            : selectedAsset.defaultMandateSize;
    return Math.max(0, Number((target - activeMandate.executedSize).toFixed(6)));
  }, [activeMandate, activeSecret, validSize, parsedSize, selectedAsset.defaultMandateSize]);

  const committedTargetSize = useMemo(() => {
    if (!activeMandate) return validSize ? parsedSize : selectedAsset.defaultMandateSize;
    if (activeSecret && activeSecret.mandateId === activeMandate.mandateId) {
      return activeSecret.totalSize;
    }
    if (activeMandate.revealedTotalSize > 0) return activeMandate.revealedTotalSize;
    return validSize ? parsedSize : selectedAsset.defaultMandateSize;
  }, [activeMandate, activeSecret, validSize, parsedSize, selectedAsset.defaultMandateSize]);

  const handleExecuteNextSlice = async () => {
    if (!activeMandate) return;
    const cap = remainingCommittedSize > 0 ? remainingCommittedSize : activeMandate.maxSliceSize;
    await dispatchAction("execute_slice", {
      mandateId: activeMandate.mandateId,
      requestedSliceCap: cap
    });
  };

  const handleAutoCompleteSlices = async () => {
    if (!activeMandate) return;
    await dispatchAction("auto_execute", {
      mandateId: activeMandate.mandateId,
      targetTotalSize: committedTargetSize
    });
  };

  const handleRevealMandate = async () => {
    if (!activeMandate) return;
    if (!activeSecret || activeSecret.mandateId !== activeMandate.mandateId) {
      setErrorBanner("Client commitment secret belongs to a different session. Reset or create a new mandate.");
      return;
    }
    await dispatchAction("reveal_mandate", {
      mandateId: activeMandate.mandateId,
      totalSize: activeSecret.totalSize,
      salt: activeSecret.salt,
      scheduleSeed: activeSecret.scheduleSeed
    });
  };

  const maxVisibleLevelSize = useMemo(() => {
    if (!displayedBook) return 1;
    const sizes = [...displayedBook.asks, ...displayedBook.bids].map((l) => l.size);
    return Math.max(0.0001, ...sizes);
  }, [displayedBook]);

  const activeLiveCtx = liveMarket.activeContext;

  return (
    <div className="mx-auto max-w-[1640px] w-full flex flex-col gap-5">
      {/* INTERACTIVE FIRST-VISIT WELCOME PILL (non-blocking) */}
      {showTourPrompt && !tourOpen && (
        <div className="p-3 px-4 rounded-2xl bg-[#0f172a] border border-[#2563eb]/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#2563eb] text-white">
              <Compass size={16} weight="bold" aria-hidden="true" />
            </span>
            <div className="flex flex-col">
              <span className="body-4 text-white">New to Vernier execution desk?</span>
              <span className="caption-4 text-[#93c5fd]">
                Take the 7 step guided spotlight tour covering live charts, sealed commitments, and stress tests.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowTourPrompt(false);
                setTourOpen(true);
              }}
              className="btn-primary !py-1.5 !px-3.5"
            >
              <span>Start tour</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowTourPrompt(false);
                try {
                  window.localStorage.setItem("vernier_desk_tour_seen", "1");
                } catch {
                  // Ignore
                }
              }}
              className="btn-secondary !py-1.5 !px-3"
            >
              <span>Dismiss</span>
            </button>
          </div>
        </div>
      )}

      {/* TOP REAL-TIME LIVE TICKER & MODE HEADER */}
      <section
        data-tour="live-ticker"
        aria-label="Live HyperCore market ticker and execution controls"
        className="panel-obsidian rounded-2xl p-3.5 flex flex-col gap-3"
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Live 4-Market Streaming Ticker Pills */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 flex-1">
            {SUPPORTED_ASSETS.map((asset) => {
              const ctx = liveMarket.contexts[asset.symbol];
              const isSelected = asset.assetId === assetId;
              const isUp = (ctx?.change24hPct ?? 0) >= 0;
              return (
                <button
                  key={asset.symbol}
                  type="button"
                  onClick={() => handleAssetChange(asset.assetId)}
                  className={`py-2 px-3 rounded-xl text-left flex items-center justify-between gap-2 transition-all duration-300 ease-vernier border ${
                    isSelected
                      ? "bg-[#111b2e] border-[#3b82f6] shadow-[0_0_20px_-6px_rgba(37,99,235,0.55)]"
                      : "bg-[#080b10] border-[#1e2636] hover:border-[#2b364d]"
                  }`}
                >
                  <div className="flex flex-col">
                    <span className="caption-3 font-mono text-white">{asset.symbol}-PERP</span>
                    <span className="caption-5 font-mono text-[#64748b]">
                      {ctx?.dayVolumeUsd ? fmtUsdCompact(ctx.dayVolumeUsd) : "24h Vol"}
                    </span>
                  </div>
                  <div className="flex flex-col items-end tabular-nums">
                    <span
                      key={`${asset.symbol}-${ctx?.updatedAtMs}`}
                      className={`caption-3 font-mono text-white rounded px-1 ${
                        ctx?.tickDir === "up"
                          ? "tick-flash-up"
                          : ctx?.tickDir === "down"
                            ? "tick-flash-down"
                            : ""
                      }`}
                    >
                      ${fmtPx(ctx?.midPrice ?? asset.fallbackMidUsd, asset.priceDecimals)}
                    </span>
                    <span className={`caption-5 font-mono ${isUp ? "text-[#22c55e]" : "text-[#ef4444]"}`}>
                      {isUp ? "+" : ""}
                      {(ctx?.change24hPct ?? 0).toFixed(2)}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Action Controls: Network Switcher + Tour Button + Refresh */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#080b10] border border-[#1e2636]">
              <button
                type="button"
                onClick={() => setTargetMode("devnet_vm")}
                className={`py-1 px-2.5 rounded-full caption-4 font-mono transition-colors duration-300 ease-vernier ${
                  targetMode === "devnet_vm" ? "bg-[#2563eb] text-white" : "text-[#8e96a4] hover:text-white"
                }`}
              >
                Local Sandbox
              </button>
              <button
                type="button"
                onClick={() => connectElysiumWallet("elysium_testnet")}
                className={`py-1 px-2.5 rounded-full caption-4 font-mono transition-colors duration-300 ease-vernier ${
                  targetMode === "elysium_testnet" ? "bg-[#2563eb] text-white" : "text-[#8e96a4] hover:text-white"
                }`}
              >
                99801
              </button>
              <button
                type="button"
                onClick={() => connectElysiumWallet("elysium_mainnet")}
                className={`py-1 px-2.5 rounded-full caption-4 font-mono transition-colors duration-300 ease-vernier ${
                  targetMode === "elysium_mainnet" ? "bg-[#2563eb] text-white" : "text-[#8e96a4] hover:text-white"
                }`}
              >
                99901
              </button>
            </div>

            {walletAddress && (
              <span className="inline-flex items-center gap-1 py-1.5 px-3 rounded-full bg-[#111722] border border-[#243047] caption-4 font-mono text-white">
                <Wallet size={13} aria-hidden="true" />
                {shortHex(walletAddress)} · {walletChainId}
              </span>
            )}

            <button
              type="button"
              onClick={() => setTourOpen(true)}
              className="btn-primary !py-1.5 !px-3.5 !text-xs font-mono tracking-wider"
            >
              <Compass size={14} weight="bold" aria-hidden="true" />
              <span>TAKE TOUR</span>
            </button>

            <button
              type="button"
              onClick={() => fetchDevnetState(assetId, scenario, isBuy)}
              disabled={busyAction !== null}
              className="btn-secondary !py-1.5 !px-3"
              aria-label="Refresh live books"
            >
              <ArrowsClockwise size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Active Asset Institutional Telemetry Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1e2636] caption-4 font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-5 text-[#8e96a4]">
            <span className="inline-flex items-center gap-1.5 text-white font-semibold">
              <span className="relative flex h-2 w-2">
                <span
                  className={`live-pulse-ring absolute inline-flex h-full w-full rounded-full ${
                    liveMarket.wsStatus === "live" ? "bg-[#22c55e]" : "bg-[#f59e0b]"
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    liveMarket.wsStatus === "live" ? "bg-[#22c55e]" : "bg-[#f59e0b]"
                  }`}
                />
              </span>
              {selectedAsset.codeLabel}
            </span>
            <span>
              Mark <span className="text-white">${fmtPx(activeLiveCtx.markPrice, selectedAsset.priceDecimals)}</span>
            </span>
            <span>
              Funding{" "}
              <span className={activeLiveCtx.fundingRatePct >= 0 ? "text-[#22c55e]" : "text-[#ef4444]"}>
                {activeLiveCtx.fundingRatePct >= 0 ? "+" : ""}
                {activeLiveCtx.fundingRatePct.toFixed(4)}%
              </span>
            </span>
            <span>
              Open Interest{" "}
              <span className="text-white">
                {activeLiveCtx.openInterestUsd > 0 ? fmtUsdCompact(activeLiveCtx.openInterestUsd) : "Live"}
              </span>
            </span>
            <span>
              CG Global VWAP{" "}
              <span className="text-[#60a5fa]">
                {state ? `$${fmtPx(state.regime.globalVwapUsd, selectedAsset.priceDecimals)}` : "..."}
              </span>
            </span>
          </div>

          <span className="caption-5 text-[#64748b]">
            Local EVM Sandbox (Solidity 0.8.26) · ArbBlock #{state?.arbBlockNumber.toLocaleString() ?? "..."}
          </span>
        </div>
      </section>

      {/* INLINE SYSTEM MESSAGES */}
      {errorBanner && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-[#2a1215] border border-[#ef4444]/50 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3">
            <WarningCircle size={18} className="text-[#ef4444] shrink-0" aria-hidden="true" />
            <p className="body-5 text-white">{errorBanner}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="caption-3 text-[#fca5a5] hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusMessage && !errorBanner && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-[#0f1d38] border border-[#3b82f6]/50 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3">
            <CheckCircle size={18} weight="fill" className="text-[#60a5fa] shrink-0" aria-hidden="true" />
            <p className="body-5 text-white">{statusMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="caption-3 text-[#93c5fd] hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {loadingInitial || !state || !displayedBook ? (
        <div
          className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_310px_350px] gap-5"
          aria-busy="true"
          aria-label="Loading execution workspace"
        >
          <div className="h-[520px] rounded-2xl bg-[#0c1017] animate-pulse" />
          <div className="h-[520px] rounded-2xl bg-[#0c1017] animate-pulse" />
          <div className="h-[520px] rounded-2xl bg-[#0c1017] animate-pulse" />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {/* MAIN 3-COLUMN TRADING TERMINAL (Chart | Order Book / Trades | Mandate Ticket) */}
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_310px_350px] gap-5 items-stretch">
            {/* LEFT (FLEX): TALL REAL-TIME CHART STAGE */}
            <div className="min-w-0 flex flex-col">
              <LiveCharts
                symbol={selectedAsset.symbol}
                priceDecimals={selectedAsset.priceDecimals}
                interval={chartInterval}
                onIntervalChange={setChartInterval}
                candles={liveMarket.candles}
                candlesKey={liveMarket.candlesKey}
                candlesLoading={liveMarket.candlesLoading}
                midPrice={displayedBook.midPrice}
                bids={displayedBook.bids}
                asks={displayedBook.asks}
                globalVwapUsd={state.regime.globalVwapUsd}
                arrivalMidUsd={activeMandate?.arrivalMidUsd}
                achievedVwapUsd={activeMandate?.tca.achievedVwapUsd}
                maxSlippageBps={Math.max(5, Number(maxSlippageBps) || 45)}
                isBuy={isBuy}
                mandateSize={validSize ? parsedSize : selectedAsset.defaultMandateSize}
                maxDepthParticipationBps={Math.max(100, Math.round((Number(maxDepthSharePct) || 25) * 100))}
                scenario={scenario}
                trades={liveMarket.trades}
                wsStatus={liveMarket.wsStatus}
              />
            </div>

            {/* CENTER (310px): TABBED ORDER BOOK | TRADES + 3-BLOCK ANTI-SPOOF RING */}
            <section
              data-tour="el1read-book"
              aria-label="Live Hyperliquid order book and trade prints"
              className="panel-obsidian rounded-2xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="flex flex-col gap-3">
                {/* Order Book / Trades Underline Tabs */}
                <div className="flex items-center justify-between border-b border-[#1e2636] pb-2">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => setBookPanelTab("book")}
                      className={`caption-3 font-mono pb-1.5 -mb-2.5 border-b-2 transition-colors duration-300 ${
                        bookPanelTab === "book"
                          ? "text-white border-[#3b82f6]"
                          : "text-[#64748b] border-transparent hover:text-white"
                      }`}
                    >
                      Order Book
                    </button>
                    <button
                      type="button"
                      onClick={() => setBookPanelTab("trades")}
                      className={`caption-3 font-mono pb-1.5 -mb-2.5 border-b-2 transition-colors duration-300 ${
                        bookPanelTab === "trades"
                          ? "text-white border-[#3b82f6]"
                          : "text-[#64748b] border-transparent hover:text-white"
                      }`}
                    >
                      Trades
                    </button>
                  </div>
                  <span className="caption-5 font-mono text-[#64748b]">
                    {displayedBook.source === "hyperliquid_live" ? "HL API" : "MIRROR"}
                  </span>
                </div>

                {bookPanelTab === "book" ? (
                  <div className="flex flex-col gap-2">
                    <div className="grid grid-cols-3 caption-5 text-[#64748b] font-mono px-1">
                      <span>Price</span>
                      <span className="text-right">Size</span>
                      <span className="text-right">Notional</span>
                    </div>

                    {/* Asks */}
                    <div className="flex flex-col gap-1">
                      {[...displayedBook.asks].reverse().map((lvl, idx) => {
                        const ratio = Math.min(1, Math.max(0.05, lvl.size / maxVisibleLevelSize));
                        return (
                          <div key={`ask-${idx}`} className="relative overflow-hidden rounded py-1.5 px-2">
                            <div
                              style={{ transform: `scaleX(${ratio})` }}
                              className="absolute inset-0 origin-right bg-[#ef4444]/15 transition-transform duration-300 ease-vernier"
                              aria-hidden="true"
                            />
                            <div className="relative grid grid-cols-3 caption-4 font-mono tabular-nums">
                              <span className="text-[#ef4444]">
                                {fmtPx(lvl.price, selectedAsset.priceDecimals)}
                              </span>
                              <span className="text-right text-white">
                                {lvl.size.toLocaleString(undefined, {
                                  maximumFractionDigits: selectedAsset.sizeDecimals
                                })}
                              </span>
                              <span className="text-right text-[#8e96a4]">
                                ${Math.round(lvl.notionalUsd).toLocaleString()}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Spread / Mid Bar */}
                    <div className="py-2 px-3 rounded-lg bg-[#111722] border border-[#1e2636] flex items-center justify-between tabular-nums">
                      <span className="caption-3 font-mono text-white">
                        ${fmtPx(displayedBook.midPrice, selectedAsset.priceDecimals)}
                      </span>
                      <span className="caption-5 font-mono text-[#8e96a4]">
                        Spread {displayedBook.spreadBps} bps
                      </span>
                    </div>

                    {/* Bids */}
                    <div className="flex flex-col gap-1">
                      {displayedBook.bids.map((lvl, idx) => {
                        const ratio = Math.min(1, Math.max(0.05, lvl.size / maxVisibleLevelSize));
                        return (
                          <div key={`bid-${idx}`} className="relative overflow-hidden rounded py-1.5 px-2">
                            <div
                              style={{ transform: `scaleX(${ratio})` }}
                              className="absolute inset-0 origin-right bg-[#22c55e]/15 transition-transform duration-300 ease-vernier"
                              aria-hidden="true"
                            />
                            <div className="relative grid grid-cols-3 caption-4 font-mono tabular-nums">
                              <span className="text-[#22c55e]">
                                {fmtPx(lvl.price, selectedAsset.priceDecimals)}
                              </span>
                              <span className="text-right text-white">
                                {lvl.size.toLocaleString(undefined, {
                                  maximumFractionDigits: selectedAsset.sizeDecimals
                                })}
                              </span>
                              <span className="text-right text-[#8e96a4]">
                                ${Math.round(lvl.notionalUsd).toLocaleString()}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1 max-h-[340px] overflow-y-auto vernier-scroll pr-1">
                    <div className="grid grid-cols-3 caption-5 text-[#64748b] font-mono px-1 pb-1">
                      <span>Price</span>
                      <span className="text-right">Size</span>
                      <span className="text-right">Time</span>
                    </div>
                    {liveMarket.trades.length === 0 ? (
                      <p className="caption-4 text-[#8e96a4] py-6 text-center">
                        Awaiting live {selectedAsset.symbol} prints...
                      </p>
                    ) : (
                      liveMarket.trades.map((t) => (
                        <div
                          key={t.id}
                          className="grid grid-cols-3 caption-4 font-mono tabular-nums py-1 px-1.5 rounded hover:bg-[#111722]"
                        >
                          <span className={t.side === "B" ? "text-[#22c55e]" : "text-[#ef4444]"}>
                            {fmtPx(t.price, selectedAsset.priceDecimals)}
                          </span>
                          <span className="text-right text-white">
                            {t.size.toLocaleString(undefined, { maximumFractionDigits: selectedAsset.sizeDecimals })}
                          </span>
                          <span className="text-right text-[#64748b]">
                            {new Date(t.timeMs).toLocaleTimeString([], {
                              hour12: false,
                              minute: "2-digit",
                              second: "2-digit"
                            })}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* 3-block ArbSys anti-spoofing ring pinned cleanly at bottom */}
              <div className="pt-3 border-t border-[#1e2636] flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="caption-4 font-mono text-white flex items-center gap-1.5">
                    <Cube size={13} className="text-[#60a5fa]" aria-hidden="true" />
                    3 block depth ring
                  </span>
                  <button
                    type="button"
                    disabled={!activeMandate || busyAction !== null}
                    onClick={() =>
                      activeMandate &&
                      dispatchAction("sample_depth", { mandateId: activeMandate.mandateId })
                    }
                    className="py-0.5 px-2.5 rounded-full bg-[#111722] border border-[#243047] text-[#93c5fd] caption-5 font-mono hover:border-[#3b82f6] disabled:opacity-40"
                  >
                    + Sample
                  </button>
                </div>
                {activeMandate ? (
                  <div className="grid grid-cols-3 gap-1.5">
                    {activeMandate.depthRing.map((slot, idx) => (
                      <div
                        key={idx}
                        className="p-2 rounded-lg bg-[#080b10] border border-[#1e2636] flex flex-col"
                      >
                        <span className="caption-5 font-mono text-[#64748b]">
                          {slot.arbBlock > 0 ? `#${slot.arbBlock}` : "Empty"}
                        </span>
                        <span className="caption-4 font-mono tabular-nums text-white">
                          {slot.arbBlock > 0
                            ? slot.executableDepthSize.toLocaleString(undefined, { maximumFractionDigits: 1 })
                            : "0"}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="caption-5 text-[#8e96a4]">
                    Commit a mandate to start 100 ms ring buffer sampling.
                  </p>
                )}
              </div>
            </section>

            {/* RIGHT (350px): SEALED MANDATE EXECUTION TICKET */}
            <section
              data-tour="mandate-ticket"
              aria-label="Create sealed iceberg mandate"
              className="panel-obsidian rounded-2xl p-4 flex flex-col justify-between gap-4"
            >
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="title-3 text-white">Sealed Mandate</h1>
                  <span className="py-0.5 px-2.5 rounded-full bg-[#111722] border border-[#243047] caption-5 font-mono text-[#60a5fa]">
                    Sandbox EVM
                  </span>
                </div>

                {/* Non-custodial agent badge */}
                <div className="p-3 rounded-xl bg-[#080b10] border border-[#1e2636] flex items-center justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="caption-4 text-white flex items-center gap-1.5">
                      <LockKey size={13} weight="fill" className="text-[#22c55e]" aria-hidden="true" />
                      Trade only agent
                    </span>
                    <span className="caption-5 font-mono text-[#64748b]">
                      {shortHex(state.tradeAgentAddress, 6, 4)} · No withdraw
                    </span>
                  </div>
                  {state.agentBound ? (
                    <span className="py-0.5 px-2 rounded-full bg-[#22c55e]/15 border border-[#22c55e]/40 caption-5 font-mono text-[#86efac]">
                      Bound
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => dispatchAction("bind_agent")}
                      className="btn-secondary !py-1 !px-2.5"
                    >
                      Bind
                    </button>
                  )}
                </div>

                <form onSubmit={handleCreateMandate} className="flex flex-col gap-3.5">
                  {/* Direction */}
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#080b10] border border-[#1e2636]">
                    <button
                      type="button"
                      onClick={() => setIsBuy(true)}
                      className={`py-2 px-3 rounded-lg button-sm transition-colors duration-300 ease-vernier ${
                        isBuy ? "bg-[#22c55e] text-[#05070a]" : "text-[#8e96a4] hover:text-white"
                      }`}
                    >
                      Buy
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsBuy(false)}
                      className={`py-2 px-3 rounded-lg button-sm transition-colors duration-300 ease-vernier ${
                        !isBuy ? "bg-[#ef4444] text-white" : "text-[#8e96a4] hover:text-white"
                      }`}
                    >
                      Sell
                    </button>
                  </div>

                  {/* Sealed parent order size */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="total-size-input" className="caption-4 text-[#8e96a4]">
                        Size ({selectedAsset.symbol})
                      </label>
                      <span className="caption-5 text-[#60a5fa] flex items-center gap-1 font-mono">
                        <EyeSlash size={12} aria-hidden="true" />
                        Sealed
                      </span>
                    </div>
                    <input
                      id="total-size-input"
                      type="number"
                      step="any"
                      min="0.001"
                      required
                      value={totalSizeInput}
                      onChange={(e) => setTotalSizeInput(e.target.value)}
                      className="w-full py-2.5 px-3 rounded-xl bg-[#080b10] border border-[#243047] focus:border-[#3b82f6] text-white font-mono body-2 tabular-nums transition-colors"
                    />
                    <div className="flex items-center justify-between px-0.5 caption-5 font-mono text-[#64748b]">
                      <span>
                        ≈ $
                        {Math.round(
                          (validSize ? parsedSize : selectedAsset.defaultMandateSize) * displayedBook.midPrice
                        ).toLocaleString()}
                      </span>
                      <span>Hash {shortHex(draftCommitment, 6, 4)}</span>
                    </div>
                  </div>

                  {/* 4 Microstructure guardrails */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="flex flex-col gap-1">
                      <label htmlFor="max-slip-input" className="caption-5 text-[#8e96a4]">
                        Max slippage (bps)
                      </label>
                      <input
                        id="max-slip-input"
                        type="number"
                        min="5"
                        max="1500"
                        required
                        value={maxSlippageBps}
                        onChange={(e) => setMaxSlippageBps(e.target.value)}
                        className="w-full py-2 px-2.5 rounded-lg bg-[#080b10] border border-[#1e2636] focus:border-[#3b82f6] text-white font-mono caption-3 tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label htmlFor="depth-share-input" className="caption-5 text-[#8e96a4]">
                        Depth share (%)
                      </label>
                      <input
                        id="depth-share-input"
                        type="number"
                        min="2"
                        max="100"
                        required
                        value={maxDepthSharePct}
                        onChange={(e) => setMaxDepthSharePct(e.target.value)}
                        className="w-full py-2 px-2.5 rounded-lg bg-[#080b10] border border-[#1e2636] focus:border-[#3b82f6] text-white font-mono caption-3 tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label htmlFor="cg-disloc-input" className="caption-5 text-[#8e96a4]">
                        CG cap (bps)
                      </label>
                      <input
                        id="cg-disloc-input"
                        type="number"
                        min="5"
                        max="500"
                        required
                        value={maxDislocationBps}
                        onChange={(e) => setMaxDislocationBps(e.target.value)}
                        className="w-full py-2 px-2.5 rounded-lg bg-[#080b10] border border-[#1e2636] focus:border-[#3b82f6] text-white font-mono caption-3 tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label htmlFor="spread-cap-input" className="caption-5 text-[#8e96a4]">
                        Max spread (bps)
                      </label>
                      <input
                        id="spread-cap-input"
                        type="number"
                        min="2"
                        max="300"
                        required
                        value={maxSpreadBps}
                        onChange={(e) => setMaxSpreadBps(e.target.value)}
                        className="w-full py-2 px-2.5 rounded-lg bg-[#080b10] border border-[#1e2636] focus:border-[#3b82f6] text-white font-mono caption-3 tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Pre-trade estimate */}
                  {preTradeTca && (
                    <div className="p-3 rounded-xl bg-[#080b10] border border-[#1e2636] flex flex-col gap-1.5 tabular-nums">
                      <div className="flex items-center justify-between">
                        <span className="caption-4 text-[#8e96a4]">Est. child slices</span>
                        <span className="caption-4 font-mono text-[#60a5fa]">
                          ~{preTradeTca.estimatedChildSlices} slices
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="caption-4 text-[#8e96a4]">Sweep cost</span>
                        <span className="caption-4 font-mono text-[#ef4444]">
                          -${Math.round(preTradeTca.naiveSweepSlippageCostUsd).toLocaleString()} ({preTradeTca.naiveSweepImpactBps} bps)
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="caption-4 text-white">Projected savings</span>
                        <span className="caption-4 font-mono text-[#22c55e]">
                          +${Math.round(preTradeTca.projectedSavingsUsd).toLocaleString()} ({preTradeTca.projectedSavingsBps} bps)
                        </span>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="btn-primary w-full justify-center !py-3 mt-1"
                  >
                    <ShieldCheck size={17} weight="fill" aria-hidden="true" />
                    <span>
                      {busyAction === "create_mandate"
                        ? "Committing on EVM..."
                        : "COMMIT SEALED MANDATE"}
                    </span>
                  </button>
                </form>
              </div>
            </section>
          </div>

          {/* BOTTOM FULL-WIDTH INSTITUTIONAL DOCK (Stress Lab + CoinGecko | Execution + TCA + Event Log) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT DOCK (5 cols): STRESS LAB + COINGECKO REGIME */}
            <div className="lg:col-span-5 flex flex-col gap-5">
              {/* Adversarial Stress Lab */}
              <section
                data-tour="stress-lab"
                aria-label="Market stress test condition"
                className="panel-obsidian rounded-2xl p-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="title-3 text-white flex items-center gap-2">
                    <Flashlight size={16} className="text-[#f59e0b]" aria-hidden="true" />
                    Adversarial stress lab
                  </h2>
                  <span className="caption-5 font-mono text-[#64748b]">6 SCENARIOS</span>
                </div>
                <select
                  aria-label="Select market stress test condition"
                  value={scenario}
                  onChange={(e) => setScenario(e.target.value as AnomalyScenario)}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#080b10] border border-[#243047] focus:border-[#3b82f6] text-white body-5"
                >
                  {SCENARIO_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="caption-2 text-[#8e96a4]">
                  {SCENARIO_OPTIONS.find((s) => s.id === scenario)?.description}
                </p>
              </section>

              {/* CoinGecko EIP-712 Cross-Venue Regime */}
              <section
                data-tour="coingecko-regime"
                aria-label="CoinGecko cross venue regime verification"
                className="panel-obsidian rounded-2xl p-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="title-3 text-white flex items-center gap-2">
                    <GlobeHemisphereWest size={17} className="text-[#60a5fa]" aria-hidden="true" />
                    CoinGecko EIP 712 regime
                  </h2>
                  <span className="py-0.5 px-2.5 rounded-full bg-[#080b10] border border-[#1e2636] caption-5 font-mono text-[#60a5fa]">
                    {state.regime.source === "coingecko_live" ? "CG LIVE" : "MIRROR"} ·{" "}
                    {(state.regime.recommendedSliceFactorBps / 100).toFixed(0)}%
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                  <div className="p-3 rounded-xl bg-[#080b10] border border-[#1e2636] flex flex-col">
                    <span className="caption-5 text-[#8e96a4]">Global VWAP</span>
                    <span className="caption-3 font-mono text-white">
                      ${fmtPx(state.regime.globalVwapUsd, selectedAsset.priceDecimals)}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-[#080b10] border border-[#1e2636] flex flex-col">
                    <span className="caption-5 text-[#8e96a4]">Dislocation</span>
                    <span
                      className={`caption-3 font-mono ${
                        Math.abs(state.regime.dislocationVsHyperCoreBps) > (Number(maxDislocationBps) || 28)
                          ? "text-[#ef4444]"
                          : "text-[#22c55e]"
                      }`}
                    >
                      {state.regime.dislocationVsHyperCoreBps >= 0 ? "+" : ""}
                      {state.regime.dislocationVsHyperCoreBps} bps
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-[#080b10] border border-[#1e2636] flex flex-col">
                    <span className="caption-5 text-[#8e96a4]">Vol ({state.regime.volatilityMethod === "coingecko_ohlc_log_returns" ? "OHLC" : "Est"})</span>
                    <span className="caption-3 font-mono text-white">
                      {state.regime.realizedVolBps} bps
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 pt-1">
                  {state.regime.venueTickers.slice(0, 4).map((vt) => (
                    <div
                      key={`${vt.venue}-${vt.pair}`}
                      className="flex items-center justify-between caption-4 font-mono text-[#8e96a4] tabular-nums"
                    >
                      <span>
                        {vt.venue} ({vt.pair})
                      </span>
                      <span className="text-white">${fmtPx(vt.lastUsd, selectedAsset.priceDecimals)}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {/* RIGHT DOCK (7 cols): EXECUTION CONTROLS, TCA PROOF & VERIFIED EVM LOG */}
            <section
              aria-label="Slice execution controller, TCA receipt, and EVM event log"
              className="lg:col-span-7 panel-obsidian rounded-2xl p-5 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="title-3 text-white">Active mandate, TCA proof, and EVM ledger</h2>
                {activeMandate && (
                  <span className="py-0.5 px-2.5 rounded-full bg-[#111722] border border-[#243047] caption-5 font-mono text-[#60a5fa]">
                    #{activeMandate.mandateId} · {activeMandate.status}
                  </span>
                )}
              </div>

              <div data-tour="execution-controls" className="flex flex-col gap-3">
                {!activeMandate ? (
                  <div className="p-5 rounded-xl bg-[#080b10] border border-[#1e2636] flex flex-col gap-1.5">
                    <span className="title-4 text-white">No active mandate committed yet</span>
                    <p className="caption-2 text-[#8e96a4]">
                      Configure parent size and microstructure limits in the right-hand ticket, then commit
                      your sealed hash to run depth-calibrated child slices and mint an on-chain TCA receipt.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="p-4 rounded-xl bg-[#080b10] border border-[#1e2636] flex flex-col gap-3">
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="caption-4 text-[#8e96a4]">
                          {activeMandate.isBuy ? "Buy" : "Sell"} {activeMandate.assetSymbol} filled
                        </span>
                        <span className="caption-3 font-mono text-white">
                          {activeMandate.executedSize.toLocaleString(undefined, { maximumFractionDigits: 3 })} /{" "}
                          {committedTargetSize.toLocaleString(undefined, { maximumFractionDigits: 3 })}{" "}
                          {activeMandate.assetSymbol}
                        </span>
                      </div>

                      <div className="h-2 w-full rounded-full bg-[#111722] overflow-hidden">
                        <div
                          style={{
                            transform: `scaleX(${Math.min(
                              1,
                              activeMandate.executedSize / Math.max(0.0001, committedTargetSize)
                            )})`
                          }}
                          className="h-full w-full origin-left bg-[#3b82f6] transition-transform duration-500 ease-vernier"
                        />
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                        <div className="p-2.5 rounded-lg bg-[#0c1017] border border-[#1e2636] flex flex-col">
                          <span className="caption-5 text-[#8e96a4]">Arrival mid</span>
                          <span className="caption-3 font-mono text-white">
                            ${fmtPx(activeMandate.arrivalMidUsd, selectedAsset.priceDecimals)}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#0c1017] border border-[#1e2636] flex flex-col">
                          <span className="caption-5 text-[#8e96a4]">Achieved VWAP</span>
                          <span className="caption-3 font-mono text-white">
                            {activeMandate.tca.achievedVwapUsd > 0
                              ? `$${fmtPx(activeMandate.tca.achievedVwapUsd, selectedAsset.priceDecimals)}`
                              : "Pending"}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#0c1017] border border-[#1e2636] flex flex-col">
                          <span className="caption-5 text-[#8e96a4]">Sweep benchmark</span>
                          <span className="caption-3 font-mono text-[#ef4444]">
                            {activeMandate.tca.naiveSweepVwapUsd > 0
                              ? `$${fmtPx(activeMandate.tca.naiveSweepVwapUsd, selectedAsset.priceDecimals)}`
                              : "Pending"}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#111b2e] border border-[#2563eb]/40 flex flex-col">
                          <span className="caption-5 text-[#93c5fd]">Slippage saved</span>
                          <span className="caption-3 font-mono text-[#22c55e]">
                            {activeMandate.tca.slicesFilled > 0
                              ? `+${activeMandate.tca.slippageSavedVsSweepBps} bps ($${Math.round(
                                  activeMandate.tca.slippageSavedUsd
                                ).toLocaleString()})`
                              : "0 bps"}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 caption-5 font-mono text-[#8e96a4]">
                        <span>Filled slices: {activeMandate.slicesFilled} · Paused toxic: {activeMandate.slicesPaused}</span>
                        <span>Hard Cap: {activeMandate.maxCumulativeSize.toLocaleString(undefined, { maximumFractionDigits: 3 })} {activeMandate.assetSymbol}</span>
                        <span>Commitment: {shortHex(activeMandate.sizeCommitment, 10, 6)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {activeMandate.status === "ACTIVE" && remainingCommittedSize > 0 && (
                        <>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={handleExecuteNextSlice}
                            className="btn-primary !py-2.5 !px-5"
                          >
                            <Play size={15} weight="fill" aria-hidden="true" />
                            <span>{busyAction === "execute_slice" ? "Executing..." : "Next slice"}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null || scenario !== "normal"}
                            onClick={handleAutoCompleteSlices}
                            className="btn-secondary !py-2.5 !px-4"
                          >
                            <Lightning size={15} weight="fill" aria-hidden="true" />
                            <span>{busyAction === "auto_execute" ? "Running..." : "Auto finish"}</span>
                          </button>
                        </>
                      )}

                      {activeMandate.status === "IN_FLIGHT" && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            dispatchAction("self_heal_timeout", { mandateId: activeMandate.mandateId })
                          }
                          className="btn-primary !py-2.5 !px-5"
                        >
                          <FirstAidKit size={16} weight="fill" aria-hidden="true" />
                          <span>Self heal via EL1Read delta</span>
                        </button>
                      )}

                      {activeMandate.status === "ACTIVE" &&
                        remainingCommittedSize <= 0 &&
                        activeMandate.executedSize > 0 && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={handleRevealMandate}
                            className="btn-primary !py-2.5 !px-5"
                          >
                            <Eye size={16} weight="fill" aria-hidden="true" />
                            <span>Reveal and mint TCA receipt</span>
                          </button>
                        )}

                      {activeMandate.status === "ACTIVE" && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            dispatchAction("cancel_mandate", { mandateId: activeMandate.mandateId })
                          }
                          className="btn-secondary !py-2.5 !px-4"
                        >
                          <Prohibit size={15} aria-hidden="true" />
                          <span>Cancel mandate</span>
                        </button>
                      )}
                    </div>

                    {activeMandate.status === "COMPLETED" && (
                      <div className="p-3.5 rounded-xl bg-[#0d2218] border border-[#22c55e]/40 flex flex-wrap items-center justify-between gap-2">
                        <span className="caption-3 text-[#86efac] flex items-center gap-1.5">
                          <CheckCircle size={15} weight="fill" aria-hidden="true" />
                          Commitment verified and TCA proof sealed in sandbox EVM
                        </span>
                        <span className="caption-4 font-mono text-[#cbd5e1]">
                          Revealed {activeMandate.revealedTotalSize.toLocaleString()} {activeMandate.assetSymbol} ·
                          Saved {activeMandate.tca.slippageSavedVsSweepBps} bps vs sweep
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Verified EVM Event Log */}
              <div className="p-3.5 rounded-xl bg-[#080b10] border border-[#1e2636] flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="caption-3 text-white">Sandbox EVM event log</span>
                  <span className="caption-5 font-mono text-[#64748b]">{state.txLedger.length} txs</span>
                </div>

                {state.txLedger.length === 0 ? (
                  <p className="caption-4 text-[#8e96a4]">No transactions emitted yet.</p>
                ) : (
                  <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto vernier-scroll pr-1">
                    {state.txLedger.map((tx) => (
                      <div
                        key={tx.txHash}
                        className="p-2.5 rounded-lg bg-[#0c1017] border border-[#1e2636] flex flex-col gap-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`caption-4 font-mono flex items-center gap-1 ${
                              tx.status === "paused"
                                ? "text-[#f59e0b]"
                                : tx.status === "healed"
                                  ? "text-[#60a5fa]"
                                  : "text-[#22c55e]"
                            }`}
                          >
                            {tx.status === "paused" ? (
                              <PauseCircle size={13} weight="fill" aria-hidden="true" />
                            ) : (
                              <CheckCircle size={13} weight="fill" aria-hidden="true" />
                            )}
                            {tx.eventName}
                          </span>
                          <span className="caption-5 font-mono text-[#64748b]">
                            {tx.gasUsed.toLocaleString()} gas
                          </span>
                        </div>
                        <p className="caption-5 text-[#cbd5e1]">{tx.summary}</p>
                        <div className="flex items-center justify-between caption-5 font-mono text-[#64748b]">
                          <span>tx {shortHex(tx.txHash, 7, 5)}</span>
                          <span>Arb #{tx.arbBlockNumber}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* INTERACTIVE SPOTLIGHT UI TOUR */}
      <VernierTour steps={DESK_TOUR_STEPS} isOpen={tourOpen} onClose={handleCloseTour} />
    </div>
  );
}
