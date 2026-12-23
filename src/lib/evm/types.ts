import type { AnomalyScenario, CoinGeckoRegimeFeed, HyperCoreBookFeed } from "../market-data";

export interface EvmTxLogEntry {
  txHash: `0x${string}`;
  action: string;
  arbBlockNumber: number;
  hcBlockNumber: number;
  gasUsed: number;
  eventName: string;
  summary: string;
  status: "success" | "paused" | "healed";
  timestampMs: number;
  details?: Record<string, string | number | boolean>;
}

export interface DevnetMandateView {
  mandateId: number;
  trader: `0x${string}`;
  tradeAgent: `0x${string}`;
  assetId: number;
  assetSymbol: string;
  isBuy: boolean;
  status: "NONE" | "ACTIVE" | "IN_FLIGHT" | "COMPLETED" | "CANCELLED";
  sizeCommitment: `0x${string}`;
  arrivalMidUsd: number;
  arrivalHcBlock: number;
  lastHcBlock: number;
  arrivalArbBlock: number;
  maxSlippageBps: number;
  maxDepthParticipationBps: number;
  maxSpreadBps: number;
  maxCrossVenueDislocationBps: number;
  minSliceSize: number;
  maxSliceSize: number;
  maxCumulativeSize: number;
  executedSize: number;
  executedNotionalUsd: number;
  revealedTotalSize: number;
  slicesSubmitted: number;
  slicesFilled: number;
  slicesPaused: number;
  activeIntentId: `0x${string}`;
  activeIntentSize: number;
  inFlightSinceArbBlock: number;
  depthRing: Array<{ arbBlock: number; executableDepthSize: number }>;
  tca: {
    arrivalMidUsd: number;
    achievedVwapUsd: number;
    naiveSweepVwapUsd: number;
    executedSize: number;
    revealedTotalSize: number;
    implementationShortfallBps: number;
    slippageSavedVsSweepBps: number;
    slippageSavedUsd: number;
    slicesFilled: number;
    slicesPaused: number;
  };
}

export interface DevnetStateResponse {
  chainId: number;
  arbBlockNumber: number;
  contracts: {
    arbSys: `0x${string}`;
    el1Read: `0x${string}`;
    coreWriter: `0x${string}`;
    regimeVerifier: `0x${string}`;
    vernierEngine: `0x${string}`;
  };
  traderAddress: `0x${string}`;
  tradeAgentAddress: `0x${string}`;
  regimeSignerAddress: `0x${string}`;
  agentBound: boolean;
  activeMandate: DevnetMandateView | null;
  book: HyperCoreBookFeed;
  regime: CoinGeckoRegimeFeed;
  latestRegimeSignature?: `0x${string}`;
  txLedger: EvmTxLogEntry[];
  activeScenario: AnomalyScenario;
}
