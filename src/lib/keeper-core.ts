export const MANDATE_STATUS = ["NONE", "ACTIVE", "IN_FLIGHT", "COMPLETED", "CANCELLED"] as const;
export type MandateStatusName = (typeof MANDATE_STATUS)[number];

export interface KeeperMandateSnapshot {
  assetId: number;
  isBuy: boolean;
  status: MandateStatusName;
  executedSizeE8: bigint;
  maxCumulativeSizeE8: bigint;
  callbackTimeoutArbBlocks: bigint;
  inFlightSinceArbBlock: bigint;
}

export interface KeeperSignedRegime {
  attestation: {
    assetId: number;
    globalVwapE8: bigint;
    globalVolume24hUsdE8: bigint;
    realizedVolBps: number;
    crossVenueSpreadBps: number;
    recommendedSliceFactorBps: number;
    attestedAtMs: bigint;
    validUntilMs: bigint;
  };
  signature: `0x${string}`;
  source: string;
  globalVwapUsd: number;
}

export interface KeeperDeps {
  getArbBlockNumber: () => Promise<bigint>;
  getMandate: (mandateId: bigint) => Promise<KeeperMandateSnapshot>;
  sampleBookDepth: (mandateId: bigint) => Promise<string>;
  getSignedRegime: (assetId: number, isBuy: boolean) => Promise<KeeperSignedRegime>;
  executeSlice: (
    mandateId: bigint,
    sliceCapE8: bigint,
    signed: KeeperSignedRegime,
    wallClockMs: bigint
  ) => Promise<string>;
  reconcileStuckIntent: (mandateId: bigint) => Promise<string>;
  revealAndComplete: (
    mandateId: bigint,
    totalSizeE8: bigint,
    salt: `0x${string}`,
    scheduleSeed: `0x${string}`
  ) => Promise<string>;
}

export interface KeeperConfig {
  mandateId: bigint;
  maxSliceCapE8: bigint;
  targetTotalSizeE8: bigint;
  salt?: `0x${string}`;
  scheduleSeed?: `0x${string}`;
  lastSampledArbBlock: bigint;
  nowMs?: () => bigint;
}

export type KeeperTickResult =
  | { action: "STOP_TERMINAL"; arbBlock: bigint; status: MandateStatusName }
  | { action: "WAIT_IN_FLIGHT"; arbBlock: bigint; elapsed: bigint; timeout: bigint }
  | { action: "SELF_HEALED"; arbBlock: bigint; txHash: string }
  | { action: "REVEALED_COMPLETE"; arbBlock: bigint; txHash: string; totalSizeE8: bigint }
  | { action: "STOP_TARGET_REACHED"; arbBlock: bigint; executedSizeE8: bigint }
  | {
      action: "EXECUTED_SLICE";
      arbBlock: bigint;
      sliceCapE8: bigint;
      txHash: string;
      sampleTxHash?: string;
      sampledArbBlock: bigint;
      regimeSource: string;
      globalVwapUsd: number;
    };

export function parseMandateTuple(m: readonly any[]): KeeperMandateSnapshot {
  const statusIdx = Number(m[4]);
  return {
    assetId: Number(m[2]),
    isBuy: Boolean(m[3]),
    status: MANDATE_STATUS[statusIdx] ?? "NONE",
    executedSizeE8: BigInt(m[19] ?? 0n),
    maxCumulativeSizeE8: BigInt(m[30] ?? 0n),
    callbackTimeoutArbBlocks: BigInt(m[17] ?? 30n),
    inFlightSinceArbBlock: BigInt(m[28] ?? 0n)
  };
}

export async function runKeeperTick(
  deps: KeeperDeps,
  config: KeeperConfig
): Promise<KeeperTickResult> {
  const arbBlock = await deps.getArbBlockNumber();
  const m = await deps.getMandate(config.mandateId);

  if (m.status === "NONE" || m.status === "COMPLETED" || m.status === "CANCELLED") {
    return { action: "STOP_TERMINAL", arbBlock, status: m.status };
  }

  if (m.status === "IN_FLIGHT") {
    const elapsed = arbBlock > m.inFlightSinceArbBlock ? arbBlock - m.inFlightSinceArbBlock : 0n;
    if (elapsed >= m.callbackTimeoutArbBlocks) {
      const txHash = await deps.reconcileStuckIntent(config.mandateId);
      return { action: "SELF_HEALED", arbBlock, txHash };
    }
    return {
      action: "WAIT_IN_FLIGHT",
      arbBlock,
      elapsed,
      timeout: m.callbackTimeoutArbBlocks
    };
  }

  // Enforce both contract hard cap AND optional keeper-held private target
  const hardRemainingE8 =
    m.maxCumulativeSizeE8 > m.executedSizeE8 ? m.maxCumulativeSizeE8 - m.executedSizeE8 : 0n;

  let effectiveRemainingE8 = hardRemainingE8;
  if (config.targetTotalSizeE8 > 0n) {
    const targetRemainingE8 =
      config.targetTotalSizeE8 > m.executedSizeE8 ? config.targetTotalSizeE8 - m.executedSizeE8 : 0n;
    effectiveRemainingE8 = targetRemainingE8 < hardRemainingE8 ? targetRemainingE8 : hardRemainingE8;
  }

  if (effectiveRemainingE8 === 0n) {
    if (config.targetTotalSizeE8 > 0n && config.salt && config.scheduleSeed) {
      const txHash = await deps.revealAndComplete(
        config.mandateId,
        config.targetTotalSizeE8,
        config.salt,
        config.scheduleSeed
      );
      return {
        action: "REVEALED_COMPLETE",
        arbBlock,
        txHash,
        totalSizeE8: config.targetTotalSizeE8
      };
    }
    return { action: "STOP_TARGET_REACHED", arbBlock, executedSizeE8: m.executedSizeE8 };
  }

  let sampleTxHash: string | undefined;
  let sampledArbBlock = config.lastSampledArbBlock;
  if (arbBlock > config.lastSampledArbBlock) {
    sampleTxHash = await deps.sampleBookDepth(config.mandateId);
    sampledArbBlock = arbBlock;
  }

  const sliceCapE8 =
    config.maxSliceCapE8 > 0n && config.maxSliceCapE8 < effectiveRemainingE8
      ? config.maxSliceCapE8
      : effectiveRemainingE8;

  const signed = await deps.getSignedRegime(m.assetId, m.isBuy);
  const wallClockMs = (config.nowMs ?? (() => BigInt(Date.now())))();
  const txHash = await deps.executeSlice(config.mandateId, sliceCapE8, signed, wallClockMs);

  return {
    action: "EXECUTED_SLICE",
    arbBlock,
    sliceCapE8,
    txHash,
    sampleTxHash,
    sampledArbBlock,
    regimeSource: signed.source,
    globalVwapUsd: signed.globalVwapUsd
  };
}
