import type { CoinGeckoRegimeFeed, HyperCoreBookFeed } from "./market-data";

export interface PreTradeTcaSimulation {
  assetSymbol: string;
  isBuy: boolean;
  totalSize: number;
  notionalAtMidUsd: number;
  arrivalMidUsd: number;
  naiveSweepVwapUsd: number;
  naiveSweepImpactBps: number;
  naiveSweepSlippageCostUsd: number;
  vernierProjectedVwapUsd: number;
  vernierProjectedImpactBps: number;
  vernierProjectedCostUsd: number;
  projectedSavingsUsd: number;
  projectedSavingsBps: number;
  estimatedChildSlices: number;
  sliceSizeEstimate: number;
  visibleTop5DepthSize: number;
  visibleTop5DepthUsd: number;
  crossVenueDislocationBps: number;
  regimeAction: "EXECUTE_CALIBRATED" | "PAUSE_CROSS_VENUE_DISLOCATION" | "PAUSE_THIN_BOOK" | "PAUSE_STALE_EL1";
  regimeReason: string;
}

export function simulatePreTradeTca(params: {
  book: HyperCoreBookFeed;
  regime: CoinGeckoRegimeFeed;
  isBuy: boolean;
  totalSize: number;
  maxSlippageBps: number;
  maxDepthParticipationBps: number;
  maxSpreadBps: number;
  maxCrossVenueDislocationBps: number;
}): PreTradeTcaSimulation {
  const {
    book,
    regime,
    isBuy,
    totalSize,
    maxDepthParticipationBps,
    maxSpreadBps,
    maxCrossVenueDislocationBps
  } = params;

  const sideLadder = isBuy ? book.fullAsks : book.fullBids;
  const top5Side = isBuy ? book.asks : book.bids;
  const arrivalMid = book.midPrice;
  const notionalAtMidUsd = totalSize * arrivalMid;

  // 1. Walk full L2 ladder + tail impact model for single-shot market order sweep
  let remaining = totalSize;
  let sweepNotional = 0;
  let lastLevelPrice = arrivalMid;
  let totalVisibleSize = 0;

  for (const lvl of sideLadder) {
    if (lvl.size <= 0 || lvl.price <= 0) continue;
    lastLevelPrice = lvl.price;
    totalVisibleSize += lvl.size;
    const take = Math.min(remaining, lvl.size);
    sweepNotional += take * lvl.price;
    remaining -= take;
    if (remaining <= 0) break;
  }

  if (remaining > 0) {
    const refDepth = Math.max(totalVisibleSize, totalSize * 0.15);
    const tailImpactBps = Math.min(1500, 25 + (remaining / refDepth) * 35);
    const tailPx = isBuy
      ? lastLevelPrice * (1 + tailImpactBps / 10_000)
      : lastLevelPrice * (1 - tailImpactBps / 10_000);
    sweepNotional += remaining * tailPx;
  }

  const naiveSweepVwapUsd = totalSize > 0 ? sweepNotional / totalSize : arrivalMid;
  const naiveSweepImpactBps = Math.max(
    1,
    Math.round((Math.abs(naiveSweepVwapUsd - arrivalMid) / arrivalMid) * 10_000)
  );
  const naiveSweepSlippageCostUsd = Math.abs(naiveSweepVwapUsd - arrivalMid) * totalSize;

  // 2. Vernier depth-calibrated slicing estimate (caps each child slice to top-of-book participation)
  const top5DepthSize = top5Side.reduce((acc, l) => acc + l.size, 0);
  const top5DepthUsd = top5Side.reduce((acc, l) => acc + l.notionalUsd, 0);
  const rawSliceSize = Math.max(totalSize * 0.04, (top5DepthSize * maxDepthParticipationBps) / 10_000);
  const regimeScaledSlice = (rawSliceSize * regime.recommendedSliceFactorBps) / 10_000;
  const sliceSizeEstimate = Math.min(totalSize, Math.max(totalSize / 24, regimeScaledSlice));
  const estimatedChildSlices = Math.max(1, Math.ceil(totalSize / Math.max(1e-6, sliceSizeEstimate)));

  // Walk just one child slice across top levels to estimate per-slice marginal execution impact
  let sliceRem = sliceSizeEstimate;
  let sliceNotional = 0;
  for (const lvl of top5Side) {
    const take = Math.min(sliceRem, lvl.size);
    sliceNotional += take * lvl.price;
    sliceRem -= take;
    if (sliceRem <= 0) break;
  }
  if (sliceRem > 0 && top5Side.length > 0) {
    sliceNotional += sliceRem * top5Side[top5Side.length - 1].price;
  }

  const vernierProjectedVwapUsd =
    sliceSizeEstimate > 0 ? sliceNotional / sliceSizeEstimate : arrivalMid;
  const vernierProjectedImpactBps = Math.max(
    1,
    Math.round((Math.abs(vernierProjectedVwapUsd - arrivalMid) / arrivalMid) * 10_000)
  );
  const vernierProjectedCostUsd = Math.abs(vernierProjectedVwapUsd - arrivalMid) * totalSize;

  const projectedSavingsUsd = Math.max(0, naiveSweepSlippageCostUsd - vernierProjectedCostUsd);
  const projectedSavingsBps = Math.max(0, naiveSweepImpactBps - vernierProjectedImpactBps);

  // 3. Determine active safeguard verdict
  const unfavorableDislocationBps = isBuy
    ? Math.max(0, regime.dislocationVsHyperCoreBps)
    : Math.max(0, -regime.dislocationVsHyperCoreBps);

  let regimeAction: PreTradeTcaSimulation["regimeAction"] = "EXECUTE_CALIBRATED";
  let regimeReason = `Depth persistence healthy and cross venue spread within ${maxCrossVenueDislocationBps} bps threshold`;

  if (Date.now() - book.hcTimestampMs > 3000) {
    regimeAction = "PAUSE_STALE_EL1";
    regimeReason = "EL1Read sequencer timestamp exceeded maximum staleness tolerance";
  } else if (unfavorableDislocationBps > maxCrossVenueDislocationBps) {
    regimeAction = "PAUSE_CROSS_VENUE_DISLOCATION";
    regimeReason = `HyperCore mid dislocated ${unfavorableDislocationBps} bps unfavorably vs CoinGecko global VWAP`;
  } else if (book.spreadBps > maxSpreadBps || book.activeScenario === "thin_vacuum") {
    regimeAction = "PAUSE_THIN_BOOK";
    regimeReason = "Visible book depth below minimum slice invariant or spread exceeded cap";
  }

  return {
    assetSymbol: book.symbol,
    isBuy,
    totalSize,
    notionalAtMidUsd,
    arrivalMidUsd: arrivalMid,
    naiveSweepVwapUsd,
    naiveSweepImpactBps,
    naiveSweepSlippageCostUsd,
    vernierProjectedVwapUsd,
    vernierProjectedImpactBps,
    vernierProjectedCostUsd,
    projectedSavingsUsd,
    projectedSavingsBps,
    estimatedChildSlices,
    sliceSizeEstimate,
    visibleTop5DepthSize: top5DepthSize,
    visibleTop5DepthUsd: top5DepthUsd,
    crossVenueDislocationBps: regime.dislocationVsHyperCoreBps,
    regimeAction,
    regimeReason
  };
}
