"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowsClockwise,
  CheckCircle,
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
    description: "Flashes a 1 block wall on EL1Read. Vernier clamps size to 3 block persisted minimum."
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
    label: "Stale EL1Read snapshot (9.5s lag)",
    description: "Simulates sequencer feed delay exceeding maxSequencerLagMs."
  },
  {
    id: "callback_delay",
    label: "Dropped keeper callback",
    description: "Leaves intent IN_FLIGHT so you can self heal via EL1Read position delta."
  }
];

function shortHex(hex: string, lead = 6, tail = 4): string {
  if (!hex || hex.length <= lead + tail + 2) return hex;
  return `${hex.slice(0, lead + 2)}...${hex.slice(-tail)}`;
}

export function ExecutionDesk() {
  const [targetMode, setTargetMode] = useState<ExecutionTarget>("devnet_vm");
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);

  const [assetId, setAssetId] = useState<number>(0);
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

  // Client-side sealed iceberg secret (never sent to chain until revealAndCompleteMandate)
  const [draftSalt, setDraftSalt] = useState<`0x${string}`>(() =>
    keccak256(toHex("vernier-initial-salt-seed-01"))
  );
  const [draftScheduleSeed, setDraftScheduleSeed] = useState<`0x${string}`>(() =>
    keccak256(toHex("vernier-initial-schedule-seed-01"))
  );
  const [activeSecret, setActiveSecret] = useState<SealedSecret | null>(null);

  const selectedAsset = useMemo(() => getAssetById(assetId), [assetId]);

  useEffect(() => {
    // Rotate random commitment salt strictly on client mount
    setDraftSalt(keccak256(toHex(`vernier-salt-${Date.now()}-${Math.random()}`)));
    setDraftScheduleSeed(keccak256(toHex(`vernier-seed-${Date.now()}-${Math.random()}`)));
  }, []);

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

  const preTradeTca = useMemo(() => {
    if (!state) return null;
    const size = validSize ? parsedSize : selectedAsset.defaultMandateSize;
    return simulatePreTradeTca({
      book: state.book,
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
    const eth = (typeof window !== "undefined" ? (window as any).ethereum : undefined);
    if (!eth) {
      setErrorBanner(
        "No injected EVM wallet detected in this browser. Use Instant Solidity VM mode or open with Rabby or MetaMask."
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
      setStatusMessage(`Connected wallet ${shortHex(accounts[0] ?? "")} on ${chain.name} (Chain ID ${chain.id}).`);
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

    const updated = await dispatchAction("create_mandate", {
      assetId,
      isBuy,
      sizeCommitment: commitment,
      maxSlippageBps: Math.round(slip),
      maxDepthParticipationBps: Math.round(depthPct * 100),
      maxSpreadBps: Math.round(spread),
      maxCrossVenueDislocationBps: Math.round(disloc),
      minSliceSize: minSlice,
      maxSliceSize: maxSlice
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
    if (!state) return 1;
    const sizes = [...state.book.asks, ...state.book.bids].map((l) => l.size);
    return Math.max(0.0001, ...sizes);
  }, [state]);

  return (
    <div className="mx-auto max-w-7xl flex flex-col gap-6">
      {/* TOP CONTROL HEADER */}
      <section
        aria-label="Execution mode and market selector"
        className="p-4 rounded-3xl bg-[#181818] border border-[#313131] flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      >
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="heading-5 text-white">Vernier execution desk</h1>
            <span className="py-0.5 px-2 rounded bg-[#272727] text-white caption-3 font-mono">
              Solidity 0.8.26 · EVM
            </span>
          </div>
          <p className="caption-2 text-[#9B9B9B]">
            Sealed iceberg mandates executing real VernierEngine bytecode against live HyperCore L2 depth and
            signed CoinGecko regime attestations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#1F1F1F] border border-[#313131]">
            <button
              type="button"
              onClick={() => setTargetMode("devnet_vm")}
              className={`py-1 px-3 rounded button-xsm transition-colors duration-300 ease-vernier ${
                targetMode === "devnet_vm" ? "bg-white text-black" : "text-[#9B9B9B] hover:text-white"
              }`}
            >
              Instant EVM devnet
            </button>
            <button
              type="button"
              onClick={() => connectElysiumWallet("elysium_testnet")}
              className={`py-1 px-3 rounded button-xsm transition-colors duration-300 ease-vernier ${
                targetMode === "elysium_testnet" ? "bg-white text-black" : "text-[#9B9B9B] hover:text-white"
              }`}
            >
              Testnet 99801
            </button>
            <button
              type="button"
              onClick={() => connectElysiumWallet("elysium_mainnet")}
              className={`py-1 px-3 rounded button-xsm transition-colors duration-300 ease-vernier ${
                targetMode === "elysium_mainnet" ? "bg-white text-black" : "text-[#9B9B9B] hover:text-white"
              }`}
            >
              Mainnet 99901
            </button>
          </div>

          {walletAddress && (
            <span className="inline-flex items-center gap-1 py-2 px-3 rounded-lg bg-[#272727] border border-[#313131] caption-4 font-mono text-white">
              <Wallet size={14} aria-hidden="true" />
              {shortHex(walletAddress)} · {walletChainId}
            </span>
          )}

          <button
            type="button"
            onClick={() => fetchDevnetState(assetId, scenario, isBuy)}
            disabled={busyAction !== null}
            className="btn-secondary"
            aria-label="Refresh live books"
          >
            <ArrowsClockwise size={16} aria-hidden="true" />
            <span>Refresh feeds</span>
          </button>
        </div>
      </section>

      {/* INLINE SYSTEM MESSAGES (B8 & B9: calm, specific, never window.alert) */}
      {errorBanner && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-[#181818] border border-[#313131] flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3">
            <WarningCircle size={20} className="text-white shrink-0" aria-hidden="true" />
            <p className="body-5 text-white">{errorBanner}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="caption-3 text-[#9B9B9B] hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusMessage && !errorBanner && (
        <div
          role="status"
          className="p-4 rounded-2xl bg-[#181818] border border-[#313131] flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3">
            <CheckCircle size={20} weight="fill" className="text-white shrink-0" aria-hidden="true" />
            <p className="body-5 text-white">{statusMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="caption-3 text-[#9B9B9B] hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {loadingInitial || !state ? (
        <div
          className="grid grid-cols-1 lg:grid-cols-12 gap-6"
          aria-busy="true"
          aria-label="Loading execution workspace"
        >
          <div className="lg:col-span-4 h-[560px] rounded-3xl bg-[#181818] animate-pulse" />
          <div className="lg:col-span-4 h-[560px] rounded-3xl bg-[#181818] animate-pulse" />
          <div className="lg:col-span-4 h-[560px] rounded-3xl bg-[#181818] animate-pulse" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* COLUMN 1: SEALED MANDATE BUILDER */}
          <section
            aria-label="Create sealed iceberg mandate"
            className="lg:col-span-4 p-4 rounded-3xl bg-[#181818] border border-[#313131] flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="title-2 text-white">1. Sealed mandate ticket</h2>
              <span className="py-1 px-2 rounded bg-[#272727] caption-4 font-mono text-white">
                ArbBlock #{state.arbBlockNumber.toLocaleString()}
              </span>
            </div>

            {/* Non-custodial agent status */}
            <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="caption-3 text-white flex items-center gap-1">
                  <LockKey size={14} weight="fill" aria-hidden="true" />
                  HyperCore trade only agent
                </span>
                <span className="caption-5 font-mono text-[#9B9B9B]">
                  {shortHex(state.tradeAgentAddress, 8, 6)} · Zero withdrawal right
                </span>
              </div>
              {state.agentBound ? (
                <span className="py-1 px-2 rounded bg-[#272727] caption-3 text-white">Bound</span>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => dispatchAction("bind_agent")}
                  className="btn-secondary"
                >
                  Bind agent
                </button>
              )}
            </div>

            {/* Asset switcher */}
            <div className="flex flex-col gap-2">
              <span className="caption-1 text-[#9B9B9B]">HyperCore market</span>
              <div className="grid grid-cols-4 gap-2">
                {SUPPORTED_ASSETS.map((asset) => {
                  const active = asset.assetId === assetId;
                  return (
                    <button
                      key={asset.assetId}
                      type="button"
                      onClick={() => handleAssetChange(asset.assetId)}
                      className={`py-2 px-2 rounded-lg button-sm font-mono transition-colors duration-300 ease-vernier ${
                        active
                          ? "bg-white text-black"
                          : "bg-[#1F1F1F] text-[#9B9B9B] border border-[#313131] hover:text-white"
                      }`}
                    >
                      {asset.symbol}
                    </button>
                  );
                })}
              </div>
            </div>

            <form onSubmit={handleCreateMandate} className="flex flex-col gap-4">
              {/* Direction */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setIsBuy(true)}
                  className={`py-2 px-3 rounded-lg button-sm transition-colors duration-300 ease-vernier ${
                    isBuy
                      ? "bg-white text-black"
                      : "bg-[#1F1F1F] text-[#9B9B9B] border border-[#313131] hover:text-white"
                  }`}
                >
                  Buy mandate
                </button>
                <button
                  type="button"
                  onClick={() => setIsBuy(false)}
                  className={`py-2 px-3 rounded-lg button-sm transition-colors duration-300 ease-vernier ${
                    !isBuy
                      ? "bg-white text-black"
                      : "bg-[#1F1F1F] text-[#9B9B9B] border border-[#313131] hover:text-white"
                  }`}
                >
                  Sell mandate
                </button>
              </div>

              {/* Parent order size (sealed locally) */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="total-size-input" className="caption-1 text-[#9B9B9B]">
                    Sealed parent size ({selectedAsset.symbol})
                  </label>
                  <span className="caption-4 text-[#9B9B9B] flex items-center gap-1">
                    <EyeSlash size={12} aria-hidden="true" />
                    Hidden from calldata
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
                  className="w-full py-2 px-3 rounded-lg bg-[#1F1F1F] border border-[#313131] text-white font-mono body-2"
                />
                <div className="p-2 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-0.5">
                  <span className="caption-5 text-[#9B9B9B]">On chain keccak256 commitment</span>
                  <span className="caption-4 font-mono text-white break-all">
                    {shortHex(draftCommitment, 14, 10)}
                  </span>
                </div>
              </div>

              {/* 4 Microstructure guardrails */}
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="max-slip-input" className="caption-2 text-[#9B9B9B]">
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
                    className="w-full py-2 px-3 rounded-lg bg-[#1F1F1F] border border-[#313131] text-white font-mono body-5"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="depth-share-input" className="caption-2 text-[#9B9B9B]">
                    Max depth share (%)
                  </label>
                  <input
                    id="depth-share-input"
                    type="number"
                    min="2"
                    max="100"
                    required
                    value={maxDepthSharePct}
                    onChange={(e) => setMaxDepthSharePct(e.target.value)}
                    className="w-full py-2 px-3 rounded-lg bg-[#1F1F1F] border border-[#313131] text-white font-mono body-5"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="cg-disloc-input" className="caption-2 text-[#9B9B9B]">
                    CoinGecko cap (bps)
                  </label>
                  <input
                    id="cg-disloc-input"
                    type="number"
                    min="5"
                    max="500"
                    required
                    value={maxDislocationBps}
                    onChange={(e) => setMaxDislocationBps(e.target.value)}
                    className="w-full py-2 px-3 rounded-lg bg-[#1F1F1F] border border-[#313131] text-white font-mono body-5"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="spread-cap-input" className="caption-2 text-[#9B9B9B]">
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
                    className="w-full py-2 px-3 rounded-lg bg-[#1F1F1F] border border-[#313131] text-white font-mono body-5"
                  />
                </div>
              </div>

              {/* Pre-trade walk-the-book benchmark */}
              {preTradeTca && (
                <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="caption-3 text-white">Pre trade walk the book estimate</span>
                    <span className="caption-4 font-mono text-[#9B9B9B]">
                      ~{preTradeTca.estimatedChildSlices} slices
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="caption-2 text-[#9B9B9B]">Market sweep cost</span>
                    <span className="caption-3 font-mono text-[#9B9B9B]">
                      ${Math.round(preTradeTca.naiveSweepSlippageCostUsd).toLocaleString()} (
                      {preTradeTca.naiveSweepImpactBps} bps)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="caption-2 text-white">Vernier projected savings</span>
                    <span className="caption-3 font-mono text-white">
                      +${Math.round(preTradeTca.projectedSavingsUsd).toLocaleString()} (
                      {preTradeTca.projectedSavingsBps} bps saved)
                    </span>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busyAction !== null}
                className="btn-primary w-full justify-center"
              >
                <ShieldCheck size={18} weight="fill" aria-hidden="true" />
                <span>
                  {busyAction === "create_mandate"
                    ? "Committing mandate on EVM..."
                    : "Commit sealed mandate on chain"}
                </span>
              </button>
            </form>
          </section>

          {/* COLUMN 2: LIVE EL1READ ORDER BOOK + 3-BLOCK RING + COINGECKO FEED */}
          <section
            aria-label="Live EL1Read depth and CoinGecko cross venue intelligence"
            className="lg:col-span-4 p-4 rounded-3xl bg-[#181818] border border-[#313131] flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="title-2 text-white">2. EL1Read and CoinGecko</h2>
              <span className="py-1 px-2 rounded bg-[#272727] caption-4 font-mono text-[#9B9B9B]">
                HC #{state.book.hcBlockNumber.toLocaleString()}
              </span>
            </div>

            {/* Order book ladder */}
            <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="caption-3 text-white">
                  {state.book.symbol} L2 book ({state.book.source === "hyperliquid_live" ? "Live API" : "Mirror"})
                </span>
                <span className="caption-4 font-mono text-[#9B9B9B]">
                  Spread {state.book.spreadBps} bps
                </span>
              </div>

              <div className="grid grid-cols-3 caption-5 text-[#9B9B9B] pb-1">
                <span>Price (USD)</span>
                <span className="text-right">Size ({state.book.symbol})</span>
                <span className="text-right">Notional</span>
              </div>

              {/* Asks (highest to best ask) */}
              <div className="flex flex-col gap-1">
                {[...state.book.asks].reverse().map((lvl, idx) => {
                  const ratio = Math.min(1, Math.max(0.04, lvl.size / maxVisibleLevelSize));
                  return (
                    <div key={`ask-${idx}`} className="relative overflow-hidden rounded py-1 px-2">
                      <div
                        style={{ transform: `scaleX(${ratio})` }}
                        className="absolute inset-0 origin-right bg-[#272727] transition-transform duration-500 ease-vernier"
                        aria-hidden="true"
                      />
                      <div className="relative grid grid-cols-3 caption-4 font-mono">
                        <span className="text-[#9B9B9B]">
                          {lvl.price.toLocaleString(undefined, {
                            minimumFractionDigits: selectedAsset.priceDecimals,
                            maximumFractionDigits: selectedAsset.priceDecimals
                          })}
                        </span>
                        <span className="text-right text-white">
                          {lvl.size.toLocaleString(undefined, {
                            maximumFractionDigits: selectedAsset.sizeDecimals
                          })}
                        </span>
                        <span className="text-right text-[#9B9B9B]">
                          ${Math.round(lvl.notionalUsd).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Mid bar */}
              <div className="py-1.5 px-2 rounded bg-[#272727] flex items-center justify-between">
                <span className="caption-3 font-mono text-white">
                  Mid $
                  {state.book.midPrice.toLocaleString(undefined, {
                    minimumFractionDigits: selectedAsset.priceDecimals,
                    maximumFractionDigits: selectedAsset.priceDecimals
                  })}
                </span>
                <span className="caption-4 font-mono text-[#9B9B9B]">
                  Lag {Math.max(0, Date.now() - state.book.hcTimestampMs)} ms
                </span>
              </div>

              {/* Bids (best bid downwards) */}
              <div className="flex flex-col gap-1">
                {state.book.bids.map((lvl, idx) => {
                  const ratio = Math.min(1, Math.max(0.04, lvl.size / maxVisibleLevelSize));
                  return (
                    <div key={`bid-${idx}`} className="relative overflow-hidden rounded py-1 px-2">
                      <div
                        style={{ transform: `scaleX(${ratio})` }}
                        className="absolute inset-0 origin-right bg-[#313131] transition-transform duration-500 ease-vernier"
                        aria-hidden="true"
                      />
                      <div className="relative grid grid-cols-3 caption-4 font-mono">
                        <span className="text-white">
                          {lvl.price.toLocaleString(undefined, {
                            minimumFractionDigits: selectedAsset.priceDecimals,
                            maximumFractionDigits: selectedAsset.priceDecimals
                          })}
                        </span>
                        <span className="text-right text-white">
                          {lvl.size.toLocaleString(undefined, {
                            maximumFractionDigits: selectedAsset.sizeDecimals
                          })}
                        </span>
                        <span className="text-right text-[#9B9B9B]">
                          ${Math.round(lvl.notionalUsd).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 3-block ArbSys anti-spoofing ring buffer */}
            <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="caption-3 text-white flex items-center gap-1">
                  <Cube size={14} aria-hidden="true" />3 block anti spoof depth ring
                </span>
                <button
                  type="button"
                  disabled={!activeMandate || busyAction !== null}
                  onClick={() =>
                    activeMandate &&
                    dispatchAction("sample_depth", { mandateId: activeMandate.mandateId })
                  }
                  className="py-0.5 px-2 rounded bg-[#272727] text-white caption-4 hover:bg-[#313131] disabled:opacity-40"
                >
                  + Sample 100 ms block
                </button>
              </div>

              {activeMandate ? (
                <div className="grid grid-cols-3 gap-2">
                  {activeMandate.depthRing.map((slot, idx) => (
                    <div
                      key={idx}
                      className="p-2 rounded bg-[#181818] border border-[#313131] flex flex-col gap-0.5"
                    >
                      <span className="caption-5 font-mono text-[#9B9B9B]">
                        {slot.arbBlock > 0 ? `#${slot.arbBlock}` : "Empty"}
                      </span>
                      <span className="caption-3 font-mono text-white">
                        {slot.arbBlock > 0
                          ? `${slot.executableDepthSize.toLocaleString(undefined, {
                              maximumFractionDigits: 1
                            })}`
                          : "0"}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="caption-2 text-[#9B9B9B]">
                  Commit a mandate to activate on chain 100 ms depth ring sampling.
                </p>
              )}
            </div>

            {/* CoinGecko cross-venue attestation panel */}
            <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="caption-3 text-white flex items-center gap-1">
                  <GlobeHemisphereWest size={15} aria-hidden="true" />
                  CoinGecko EIP 712 regime
                </span>
                <span className="caption-4 font-mono text-[#9B9B9B]">
                  Factor {(state.regime.recommendedSliceFactorBps / 100).toFixed(0)}%
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 rounded bg-[#181818] border border-[#313131] flex flex-col">
                  <span className="caption-5 text-[#9B9B9B]">Global CEX VWAP</span>
                  <span className="caption-3 font-mono text-white">
                    $
                    {state.regime.globalVwapUsd.toLocaleString(undefined, {
                      minimumFractionDigits: selectedAsset.priceDecimals,
                      maximumFractionDigits: selectedAsset.priceDecimals
                    })}
                  </span>
                </div>
                <div className="p-2 rounded bg-[#181818] border border-[#313131] flex flex-col">
                  <span className="caption-5 text-[#9B9B9B]">Dislocation vs EL1Read</span>
                  <span className="caption-3 font-mono text-white">
                    {state.regime.dislocationVsHyperCoreBps >= 0 ? "+" : ""}
                    {state.regime.dislocationVsHyperCoreBps} bps
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1 pt-1">
                {state.regime.venueTickers.slice(0, 3).map((vt) => (
                  <div
                    key={`${vt.venue}-${vt.pair}`}
                    className="flex items-center justify-between caption-5 font-mono text-[#9B9B9B]"
                  >
                    <span>
                      {vt.venue} ({vt.pair})
                    </span>
                    <span className="text-white">
                      $
                      {vt.lastUsd.toLocaleString(undefined, {
                        minimumFractionDigits: selectedAsset.priceDecimals,
                        maximumFractionDigits: selectedAsset.priceDecimals
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* COLUMN 3: EXECUTION CONTROLLER, ADVERSARIAL STRESS LAB & VERIFIABLE TCA PROOF */}
          <section
            aria-label="Slice execution controller and TCA receipt"
            className="lg:col-span-4 p-4 rounded-3xl bg-[#181818] border border-[#313131] flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="title-2 text-white">3. Execution and TCA proof</h2>
              {activeMandate && (
                <span className="py-1 px-2 rounded bg-[#272727] caption-3 font-mono text-white">
                  #{activeMandate.mandateId} · {activeMandate.status}
                </span>
              )}
            </div>

            {/* Adversarial market anomaly injector */}
            <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-2">
              <span className="caption-3 text-white flex items-center gap-1">
                <Flashlight size={14} aria-hidden="true" />
                Market stress test condition
              </span>
              <select
                aria-label="Select market stress test condition"
                value={scenario}
                onChange={(e) => setScenario(e.target.value as AnomalyScenario)}
                className="w-full py-2 px-3 rounded bg-[#181818] border border-[#313131] text-white body-5"
              >
                {SCENARIO_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="caption-5 text-[#9B9B9B]">
                {SCENARIO_OPTIONS.find((s) => s.id === scenario)?.description}
              </p>
            </div>

            {/* Active mandate panel or composed empty state (B9) */}
            {!activeMandate ? (
              <div className="p-6 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-3">
                <span className="title-3 text-white">No active mandate committed yet</span>
                <p className="body-6 text-[#9B9B9B]">
                  Configure your parent order size and microstructure guardrails in Step 1, then commit your
                  sealed hash on chain to start executing depth calibrated child slices.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {/* Progress & TCA live metrics */}
                <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="caption-2 text-[#9B9B9B]">
                      {activeMandate.isBuy ? "Buy" : "Sell"} {activeMandate.assetSymbol} filled
                    </span>
                    <span className="caption-3 font-mono text-white">
                      {activeMandate.executedSize.toLocaleString(undefined, { maximumFractionDigits: 4 })} /{" "}
                      {committedTargetSize.toLocaleString(undefined, { maximumFractionDigits: 4 })}{" "}
                      {activeMandate.assetSymbol}
                    </span>
                  </div>

                  {/* Progress bar animated strictly via transform: scaleX (Rule B7!) */}
                  <div className="h-2 w-full rounded bg-[#181818] overflow-hidden">
                    <div
                      style={{
                        transform: `scaleX(${Math.min(
                          1,
                          activeMandate.executedSize / Math.max(0.0001, committedTargetSize)
                        )})`
                      }}
                      className="h-full w-full origin-left bg-white transition-transform duration-500 ease-vernier"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded bg-[#181818] border border-[#313131] flex flex-col">
                      <span className="caption-5 text-[#9B9B9B]">Arrival mid</span>
                      <span className="caption-3 font-mono text-white">
                        $
                        {activeMandate.arrivalMidUsd.toLocaleString(undefined, {
                          minimumFractionDigits: selectedAsset.priceDecimals,
                          maximumFractionDigits: selectedAsset.priceDecimals
                        })}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-[#181818] border border-[#313131] flex flex-col">
                      <span className="caption-5 text-[#9B9B9B]">Achieved VWAP</span>
                      <span className="caption-3 font-mono text-white">
                        {activeMandate.tca.achievedVwapUsd > 0
                          ? `$${activeMandate.tca.achievedVwapUsd.toLocaleString(undefined, {
                              minimumFractionDigits: selectedAsset.priceDecimals,
                              maximumFractionDigits: selectedAsset.priceDecimals
                            })}`
                          : "Pending fill"}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-[#181818] border border-[#313131] flex flex-col">
                      <span className="caption-5 text-[#9B9B9B]">Sweep benchmark</span>
                      <span className="caption-3 font-mono text-[#9B9B9B]">
                        {activeMandate.tca.naiveSweepVwapUsd > 0
                          ? `$${activeMandate.tca.naiveSweepVwapUsd.toLocaleString(undefined, {
                              minimumFractionDigits: selectedAsset.priceDecimals,
                              maximumFractionDigits: selectedAsset.priceDecimals
                            })}`
                          : "Pending fill"}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-[#272727] border border-[#313131] flex flex-col">
                      <span className="caption-5 text-white">Slippage saved</span>
                      <span className="caption-3 font-mono text-white">
                        {activeMandate.tca.slicesFilled > 0
                          ? `+${activeMandate.tca.slippageSavedVsSweepBps} bps ($${Math.round(
                              activeMandate.tca.slippageSavedUsd
                            ).toLocaleString()})`
                          : "0 bps"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between caption-4 font-mono text-[#9B9B9B]">
                    <span>Slices filled: {activeMandate.slicesFilled}</span>
                    <span>Toxic slices paused: {activeMandate.slicesPaused}</span>
                  </div>
                </div>

                {/* Action buttons depending on MandateStatus */}
                {activeMandate.status === "ACTIVE" && remainingCommittedSize > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleExecuteNextSlice}
                      className="btn-primary justify-center"
                    >
                      <Play size={16} weight="fill" aria-hidden="true" />
                      <span>
                        {busyAction === "execute_slice" ? "Executing..." : "Execute next slice"}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null || scenario !== "normal"}
                      onClick={handleAutoCompleteSlices}
                      className="btn-secondary justify-center"
                      title={
                        scenario !== "normal"
                          ? "Switch stress test condition to Normal live market to auto finish"
                          : undefined
                      }
                    >
                      <Lightning size={16} weight="fill" aria-hidden="true" />
                      <span>
                        {busyAction === "auto_execute" ? "Running slices..." : "Auto finish slices"}
                      </span>
                    </button>
                  </div>
                )}

                {activeMandate.status === "IN_FLIGHT" && (
                  <div className="p-3 rounded-lg bg-[#272727] border border-[#313131] flex flex-col gap-2">
                    <span className="caption-3 text-white">
                      Intent locked IN_FLIGHT awaiting keeper callback
                    </span>
                    <p className="caption-5 text-[#9B9B9B]">
                      Vernier blocks overlapping child slices while an intent is in flight. Advance past timeout
                      and self heal directly from EL1Read position delta.
                    </p>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        dispatchAction("self_heal_timeout", { mandateId: activeMandate.mandateId })
                      }
                      className="btn-primary w-full justify-center"
                    >
                      <FirstAidKit size={16} weight="fill" aria-hidden="true" />
                      <span>Self heal via EL1Read position delta</span>
                    </button>
                  </div>
                )}

                {activeMandate.status === "ACTIVE" &&
                  remainingCommittedSize <= 0 &&
                  activeMandate.executedSize > 0 && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleRevealMandate}
                      className="btn-primary w-full justify-center"
                    >
                      <Eye size={18} weight="fill" aria-hidden="true" />
                      <span>Reveal commitment and mint TCA receipt</span>
                    </button>
                  )}

                {activeMandate.status === "COMPLETED" && (
                  <div className="p-3 rounded-lg bg-[#272727] border border-[#313131] flex flex-col gap-1">
                    <span className="caption-3 text-white flex items-center gap-1">
                      <CheckCircle size={16} weight="fill" aria-hidden="true" />
                      Commitment verified and TCA proof sealed on chain
                    </span>
                    <span className="caption-4 font-mono text-[#9B9B9B]">
                      Revealed {activeMandate.revealedTotalSize.toLocaleString()} {activeMandate.assetSymbol} ·
                      Shortfall {activeMandate.tca.implementationShortfallBps} bps · Saved{" "}
                      {activeMandate.tca.slippageSavedVsSweepBps} bps vs market sweep
                    </span>
                  </div>
                )}

                {activeMandate.status === "ACTIVE" && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      dispatchAction("cancel_mandate", { mandateId: activeMandate.mandateId })
                    }
                    className="btn-secondary w-full justify-center"
                  >
                    <Prohibit size={16} aria-hidden="true" />
                    <span>Cancel active mandate</span>
                  </button>
                )}
              </div>
            )}

            {/* On-chain EVM transaction & event ledger */}
            <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="caption-3 text-white">Verified EVM event log</span>
                <span className="caption-5 font-mono text-[#9B9B9B]">
                  {state.txLedger.length} tx{state.txLedger.length === 1 ? "" : "s"}
                </span>
              </div>

              {state.txLedger.length === 0 ? (
                <p className="caption-2 text-[#9B9B9B]">
                  No transactions emitted in this session yet.
                </p>
              ) : (
                <div className="flex flex-col gap-2 max-h-64 overflow-y-auto pr-1">
                  {state.txLedger.map((tx) => (
                    <div
                      key={tx.txHash}
                      className="p-2.5 rounded bg-[#181818] border border-[#313131] flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="caption-3 font-mono text-white flex items-center gap-1">
                          {tx.status === "paused" ? (
                            <PauseCircle size={14} weight="fill" aria-hidden="true" />
                          ) : (
                            <CheckCircle size={14} weight="fill" aria-hidden="true" />
                          )}
                          {tx.eventName}
                        </span>
                        <span className="caption-5 font-mono text-[#9B9B9B]">
                          {tx.gasUsed.toLocaleString()} gas
                        </span>
                      </div>
                      <p className="caption-2 text-[#9B9B9B]">{tx.summary}</p>
                      <div className="flex items-center justify-between caption-5 font-mono text-[#9B9B9B]">
                        <span>tx {shortHex(tx.txHash, 8, 6)}</span>
                        <span>Arb #{tx.arbBlockNumber}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
