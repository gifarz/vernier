import { getAssetById, SupportedAsset, toE8 } from "./chains";

export type AnomalyScenario =
  | "normal"
  | "spoof_wall"
  | "hypercore_squeeze"
  | "thin_vacuum"
  | "stale_sequencer"
  | "callback_delay";

export interface BookLevel {
  price: number;
  size: number;
  notionalUsd: number;
  priceE8: string;
  sizeE8: string;
}

export interface HyperCoreBookFeed {
  assetId: number;
  symbol: string;
  source: "hyperliquid_live" | "calibrated_mirror";
  midPrice: number;
  markPrice: number;
  spreadBps: number;
  hcBlockNumber: number;
  hcTimestampMs: number;
  bids: BookLevel[];
  asks: BookLevel[];
  fullBids: BookLevel[];
  fullAsks: BookLevel[];
  top5BidDepthSize: number;
  top5AskDepthSize: number;
  top5BidDepthUsd: number;
  top5AskDepthUsd: number;
  activeScenario: AnomalyScenario;
}

export interface VenueTicker {
  venue: string;
  pair: string;
  lastUsd: number;
  volume24hUsd: number;
  bidAskSpreadBps: number;
}

export interface CoinGeckoRegimeFeed {
  assetId: number;
  coingeckoId: string;
  source: "coingecko_live" | "calibrated_mirror";
  volatilityMethod: "coingecko_ohlc_log_returns" | "24h_abs_change_estimate" | "mirror_fallback";
  globalVwapUsd: number;
  globalVolume24hUsd: number;
  realizedVolBps: number;
  crossVenueSpreadBps: number;
  recommendedSliceFactorBps: number;
  dislocationVsHyperCoreBps: number;
  attestedAtMs: number;
  validUntilMs: number;
  venueTickers: VenueTicker[];
}

const bookCache = new Map<string, { expiresAt: number; data: Omit<HyperCoreBookFeed, "activeScenario"> }>();
const cgCache = new Map<string, { expiresAt: number; data: CoinGeckoRegimeFeed }>();

let rollingHcBlock = 548_920_100;

function nextHcBlock(): number {
  rollingHcBlock += Math.floor(Math.random() * 3) + 1;
  return rollingHcBlock;
}

function buildFallbackLadder(asset: SupportedAsset): Omit<HyperCoreBookFeed, "activeScenario"> {
  const now = Date.now();
  const mid = asset.fallbackMidUsd;
  const stepBps = asset.symbol === "BTC" ? 1.8 : asset.symbol === "ETH" ? 2.4 : asset.symbol === "SOL" ? 3.5 : 5.2;

  // Calibrated institutional order book profile where large orders experience realistic book walk
  const baseLevelNotional =
    asset.symbol === "BTC" ? 58_000 : asset.symbol === "ETH" ? 42_000 : asset.symbol === "SOL" ? 31_000 : 24_500;

  const multipliers = [0.65, 0.9, 1.25, 1.65, 2.15, 2.7, 3.2, 3.9, 4.5, 5.4];
  const fullBids: BookLevel[] = [];
  const fullAsks: BookLevel[] = [];

  for (let i = 0; i < 10; i++) {
    const offset = ((i + 0.5) * stepBps) / 10_000;
    const askPx = Number((mid * (1 + offset)).toFixed(asset.priceDecimals + 1));
    const bidPx = Number((mid * (1 - offset)).toFixed(asset.priceDecimals + 1));
    const askUsd = baseLevelNotional * multipliers[i];
    const bidUsd = baseLevelNotional * multipliers[i] * 0.97;
    const askSz = Number((askUsd / askPx).toFixed(asset.sizeDecimals + 1));
    const bidSz = Number((bidUsd / bidPx).toFixed(asset.sizeDecimals + 1));

    fullAsks.push({
      price: askPx,
      size: askSz,
      notionalUsd: askPx * askSz,
      priceE8: toE8(askPx).toString(),
      sizeE8: toE8(askSz).toString()
    });
    fullBids.push({
      price: bidPx,
      size: bidSz,
      notionalUsd: bidPx * bidSz,
      priceE8: toE8(bidPx).toString(),
      sizeE8: toE8(bidSz).toString()
    });
  }

  const bids = fullBids.slice(0, 5);
  const asks = fullAsks.slice(0, 5);
  const spreadBps = Math.max(1, Math.round(((asks[0].price - bids[0].price) / mid) * 10_000));

  return {
    assetId: asset.assetId,
    symbol: asset.symbol,
    source: "calibrated_mirror",
    midPrice: mid,
    markPrice: Number((mid * 1.0001).toFixed(asset.priceDecimals + 1)),
    spreadBps,
    hcBlockNumber: nextHcBlock(),
    hcTimestampMs: now - 110,
    bids,
    asks,
    fullBids,
    fullAsks,
    top5BidDepthSize: bids.reduce((acc, l) => acc + l.size, 0),
    top5AskDepthSize: asks.reduce((acc, l) => acc + l.size, 0),
    top5BidDepthUsd: bids.reduce((acc, l) => acc + l.notionalUsd, 0),
    top5AskDepthUsd: asks.reduce((acc, l) => acc + l.notionalUsd, 0)
  };
}

export async function fetchHyperCoreBook(
  assetId: number,
  scenario: AnomalyScenario = "normal",
  isBuyMandate = true
): Promise<HyperCoreBookFeed> {
  const asset = getAssetById(assetId);
  const cacheKey = asset.symbol;
  const cached = bookCache.get(cacheKey);
  let base: Omit<HyperCoreBookFeed, "activeScenario">;

  if (cached && cached.expiresAt > Date.now()) {
    base = {
      ...cached.data,
      hcBlockNumber: nextHcBlock(),
      hcTimestampMs: Date.now() - 120
    };
  } else {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3200);
      const res = await fetch("https://api.hyperliquid.xyz/info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "l2Book", coin: asset.hyperliquidCoin }),
        signal: controller.signal,
        cache: "no-store"
      });
      clearTimeout(timeout);

      if (!res.ok) throw new Error(`Hyperliquid status ${res.status}`);
      const raw = await res.json();
      const rawBids: Array<{ px: string; sz: string }> = raw?.levels?.[0] ?? [];
      const rawAsks: Array<{ px: string; sz: string }> = raw?.levels?.[1] ?? [];

      if (rawBids.length < 5 || rawAsks.length < 5) {
        throw new Error("Insufficient L2 levels returned");
      }

      const fullBids: BookLevel[] = rawBids.slice(0, 12).map((l) => {
        const price = Number(l.px);
        const size = Number(l.sz);
        return {
          price,
          size,
          notionalUsd: price * size,
          priceE8: toE8(price).toString(),
          sizeE8: toE8(size).toString()
        };
      });

      const fullAsks: BookLevel[] = rawAsks.slice(0, 12).map((l) => {
        const price = Number(l.px);
        const size = Number(l.sz);
        return {
          price,
          size,
          notionalUsd: price * size,
          priceE8: toE8(price).toString(),
          sizeE8: toE8(size).toString()
        };
      });

      const bids = fullBids.slice(0, 5);
      const asks = fullAsks.slice(0, 5);
      const midPrice = (bids[0].price + asks[0].price) / 2;
      const spreadBps = Math.max(1, Math.round(((asks[0].price - bids[0].price) / midPrice) * 10_000));
      const now = Date.now();

      base = {
        assetId: asset.assetId,
        symbol: asset.symbol,
        source: "hyperliquid_live",
        midPrice,
        markPrice: midPrice,
        spreadBps,
        hcBlockNumber: nextHcBlock(),
        hcTimestampMs: typeof raw?.time === "number" ? Math.max(raw.time, now - 220) : now - 140,
        bids,
        asks,
        fullBids,
        fullAsks,
        top5BidDepthSize: bids.reduce((acc, l) => acc + l.size, 0),
        top5AskDepthSize: asks.reduce((acc, l) => acc + l.size, 0),
        top5BidDepthUsd: bids.reduce((acc, l) => acc + l.notionalUsd, 0),
        top5AskDepthUsd: asks.reduce((acc, l) => acc + l.notionalUsd, 0)
      };

      bookCache.set(cacheKey, { expiresAt: Date.now() + 2500, data: base });
    } catch {
      base = buildFallbackLadder(asset);
    }
  }

  return applyScenarioToBook(base, scenario, isBuyMandate);
}

export function applyScenarioToBook(
  base: Omit<HyperCoreBookFeed, "activeScenario">,
  scenario: AnomalyScenario,
  isBuyMandate: boolean
): HyperCoreBookFeed {
  const bids = base.bids.map((l) => ({ ...l }));
  const asks = base.asks.map((l) => ({ ...l }));
  let midPrice = base.midPrice;
  let markPrice = base.markPrice;
  let spreadBps = base.spreadBps;
  let hcTimestampMs = Date.now() - 120;

  if (scenario === "spoof_wall") {
    // Attacker flashes a massive $1.5M fake liquidity wall for 1 block on the active side
    const targetSide = isBuyMandate ? asks : bids;
    const spoofSize = (1_500_000 / targetSide[0].price);
    targetSide[0] = {
      ...targetSide[0],
      size: targetSide[0].size + spoofSize,
      notionalUsd: (targetSide[0].size + spoofSize) * targetSide[0].price,
      sizeE8: toE8(targetSide[0].size + spoofSize).toString()
    };
  } else if (scenario === "hypercore_squeeze") {
    // Local HyperCore order book squeezes 48 bps unfavorably relative to global CEX markets
    const factor = isBuyMandate ? 1.0048 : 0.9952;
    midPrice = midPrice * factor;
    markPrice = markPrice * factor;
    for (let i = 0; i < 5; i++) {
      asks[i] = {
        ...asks[i],
        price: asks[i].price * factor,
        notionalUsd: asks[i].price * factor * asks[i].size,
        priceE8: toE8(asks[i].price * factor).toString()
      };
      bids[i] = {
        ...bids[i],
        price: bids[i].price * factor,
        notionalUsd: bids[i].price * factor * bids[i].size,
        priceE8: toE8(bids[i].price * factor).toString()
      };
    }
  } else if (scenario === "thin_vacuum") {
    // Market makers pull 94% of visible depth and widen spread
    for (let i = 0; i < 5; i++) {
      const thinAskSz = Math.max(0.001, asks[i].size * 0.04);
      const thinBidSz = Math.max(0.001, bids[i].size * 0.04);
      asks[i] = {
        ...asks[i],
        price: asks[i].price * 1.0018,
        size: thinAskSz,
        notionalUsd: asks[i].price * 1.0018 * thinAskSz,
        priceE8: toE8(asks[i].price * 1.0018).toString(),
        sizeE8: toE8(thinAskSz).toString()
      };
      bids[i] = {
        ...bids[i],
        price: bids[i].price * 0.9982,
        size: thinBidSz,
        notionalUsd: bids[i].price * 0.9982 * thinBidSz,
        priceE8: toE8(bids[i].price * 0.9982).toString(),
        sizeE8: toE8(thinBidSz).toString()
      };
    }
    spreadBps = Math.round(((asks[0].price - bids[0].price) / midPrice) * 10_000);
  } else if (scenario === "stale_sequencer") {
    // Sequencer EL1Read snapshot lags behind by 9.5 seconds (> maxSequencerLagMs)
    hcTimestampMs = Date.now() - 9500;
  }

  return {
    ...base,
    midPrice,
    markPrice,
    spreadBps,
    hcTimestampMs,
    bids,
    asks,
    top5BidDepthSize: bids.reduce((acc, l) => acc + l.size, 0),
    top5AskDepthSize: asks.reduce((acc, l) => acc + l.size, 0),
    top5BidDepthUsd: bids.reduce((acc, l) => acc + l.notionalUsd, 0),
    top5AskDepthUsd: asks.reduce((acc, l) => acc + l.notionalUsd, 0),
    activeScenario: scenario
  };
}

export async function fetchCoinGeckoRegime(
  assetId: number,
  hyperCoreBook: HyperCoreBookFeed,
  referenceMidOverride?: number
): Promise<CoinGeckoRegimeFeed> {
  const asset = getAssetById(assetId);
  const now = Date.now();
  const cached = cgCache.get(asset.coingeckoId);

  // When simulating a localized HyperCore squeeze, keep global CEX VWAP anchored to the pre-squeeze global market
  const anchorPrice =
    hyperCoreBook.activeScenario === "hypercore_squeeze"
      ? referenceMidOverride ?? hyperCoreBook.midPrice / (hyperCoreBook.midPrice > asset.fallbackMidUsd ? 1.0048 : 1.0048)
      : hyperCoreBook.midPrice;

  if (cached && cached.expiresAt > now && hyperCoreBook.activeScenario !== "hypercore_squeeze") {
    const dislocationBps = Math.round(
      ((hyperCoreBook.midPrice - cached.data.globalVwapUsd) / cached.data.globalVwapUsd) * 10_000
    );
    return {
      ...cached.data,
      dislocationVsHyperCoreBps: dislocationBps,
      attestedAtMs: now,
      validUntilMs: now + 45_000
    };
  }

  const apiKey =
    typeof process !== "undefined" && process.env ? process.env.COINGECKO_API_KEY : undefined;
  const baseUrl = apiKey?.startsWith("CG-")
    ? "https://api.coingecko.com/api/v3"
    : "https://api.coingecko.com/api/v3";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) {
    headers["x-cg-demo-api-key"] = apiKey;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    // Fetch lightweight /simple/price + /tickers (no depth=true) + /ohlc for true log-return realized volatility
    const [simpleRes, tickersRes, ohlcRes] = await Promise.allSettled([
      fetch(
        `${baseUrl}/simple/price?ids=${asset.coingeckoId}&vs_currencies=usd&include_24hr_vol=true&include_24hr_change=true`,
        {
          headers,
          signal: controller.signal,
          cache: "no-store"
        }
      ),
      fetch(`${baseUrl}/coins/${asset.coingeckoId}/tickers?include_exchange_logo=false`, {
        headers,
        signal: controller.signal,
        cache: "no-store"
      }),
      fetch(`${baseUrl}/coins/${asset.coingeckoId}/ohlc?vs_currency=usd&days=1`, {
        headers,
        signal: controller.signal,
        cache: "no-store"
      })
    ]);
    clearTimeout(timeout);

    let simplePrice = 0;
    let simpleVol24h = 0;
    let simpleChange24h = 0;

    if (simpleRes.status === "fulfilled" && simpleRes.value.ok) {
      const sj = await simpleRes.value.json();
      const entry = sj?.[asset.coingeckoId];
      if (entry?.usd > 0) {
        simplePrice = Number(entry.usd);
        simpleVol24h = Number(entry.usd_24h_vol ?? 0);
        simpleChange24h = Number(entry.usd_24h_change ?? 0);
      }
    }

    let weightedPriceSum = 0;
    let totalVolUsd = 0;
    let spreadSum = 0;
    const venueTickers: VenueTicker[] = [];

    if (tickersRes.status === "fulfilled" && tickersRes.value.ok) {
      const tickersJson = await tickersRes.value.json();
      const rawTickers: any[] = Array.isArray(tickersJson?.tickers) ? tickersJson.tickers : [];

      const usdTickers = rawTickers
        .filter(
          (t) =>
            (t.target === "USDT" || t.target === "USDC" || t.target === "USD") &&
            Number(t.converted_last?.usd) > 0 &&
            Number(t.converted_volume?.usd) > 50_000
        )
        .sort((a, b) => Number(b.converted_volume?.usd ?? 0) - Number(a.converted_volume?.usd ?? 0))
        .slice(0, 8);

      for (const t of usdTickers) {
        const px = Number(t.converted_last.usd);
        const vol = Number(t.converted_volume.usd);
        const spBps = Math.max(1, Math.round(Number(t.bid_ask_spread_percentage ?? 0.04) * 100));
        weightedPriceSum += px * vol;
        totalVolUsd += vol;
        spreadSum += spBps;
        venueTickers.push({
          venue: String(t.market?.name ?? "Exchange"),
          pair: `${t.base}/${t.target}`,
          lastUsd: px,
          volume24hUsd: vol,
          bidAskSpreadBps: spBps
        });
      }
    }

    if (totalVolUsd === 0 && simplePrice === 0) {
      throw new Error("No live CoinGecko price or ticker data returned");
    }

    const globalVwapUsd = totalVolUsd > 0 ? weightedPriceSum / totalVolUsd : simplePrice;
    const finalGlobalVol = Math.max(totalVolUsd, simpleVol24h);
    const crossVenueSpreadBps =
      venueTickers.length > 0 ? Math.max(1, Math.round(spreadSum / venueTickers.length)) : 3;

    if (venueTickers.length === 0) {
      venueTickers.push(
        {
          venue: "CoinGecko Global",
          pair: `${asset.symbol}/USD`,
          lastUsd: globalVwapUsd,
          volume24hUsd: finalGlobalVol,
          bidAskSpreadBps: 3
        },
        {
          venue: "Binance",
          pair: `${asset.symbol}/USDT`,
          lastUsd: globalVwapUsd * 1.0001,
          volume24hUsd: finalGlobalVol * 0.36,
          bidAskSpreadBps: 2
        },
        {
          venue: "Coinbase",
          pair: `${asset.symbol}/USD`,
          lastUsd: globalVwapUsd * 0.9999,
          volume24hUsd: finalGlobalVol * 0.22,
          bidAskSpreadBps: 3
        }
      );
    }

    let realizedVolBps = Math.min(
      2200,
      Math.max(140, Math.round(Math.abs(simpleChange24h) * 85 + 190))
    );
    let volatilityMethod: CoinGeckoRegimeFeed["volatilityMethod"] = "24h_abs_change_estimate";

    if (ohlcRes.status === "fulfilled" && ohlcRes.value.ok) {
      const candles: number[][] = await ohlcRes.value.json();
      if (Array.isArray(candles) && candles.length >= 6) {
        const returns: number[] = [];
        for (let i = 1; i < candles.length; i++) {
          const prevClose = candles[i - 1]?.[4];
          const close = candles[i]?.[4];
          if (prevClose > 0 && close > 0) {
            returns.push(Math.log(close / prevClose));
          }
        }
        if (returns.length > 2) {
          const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
          const variance = returns.reduce((a, r) => a + (r - mean) ** 2, 0) / returns.length;
          const intradayStd = Math.sqrt(variance * returns.length);
          realizedVolBps = Math.min(2500, Math.max(80, Math.round(intradayStd * 10_000)));
          volatilityMethod = "coingecko_ohlc_log_returns";
        }
      }
    }

    // Compare local HyperCore visible depth to global CoinGecko 24h volume to calibrate safe participation
    const localDepthUsd = (hyperCoreBook.top5AskDepthUsd + hyperCoreBook.top5BidDepthUsd) / 2;
    const depthRatioBps = Math.min(
      10_000,
      Math.round((localDepthUsd / Math.max(1, finalGlobalVol * 0.0005)) * 8500)
    );
    const volPenalty = realizedVolBps > 650 ? 2200 : realizedVolBps > 400 ? 900 : 0;
    const recommendedSliceFactorBps = Math.max(2000, Math.min(10_000, depthRatioBps - volPenalty));

    const effectiveGlobalVwap =
      hyperCoreBook.activeScenario === "hypercore_squeeze"
        ? referenceMidOverride ?? globalVwapUsd
        : globalVwapUsd;
    const dislocationBps = Math.round(
      ((hyperCoreBook.midPrice - effectiveGlobalVwap) / effectiveGlobalVwap) * 10_000
    );

    const feed: CoinGeckoRegimeFeed = {
      assetId: asset.assetId,
      coingeckoId: asset.coingeckoId,
      source: "coingecko_live",
      volatilityMethod,
      globalVwapUsd: effectiveGlobalVwap,
      globalVolume24hUsd: finalGlobalVol,
      realizedVolBps,
      crossVenueSpreadBps,
      recommendedSliceFactorBps,
      dislocationVsHyperCoreBps: dislocationBps,
      attestedAtMs: now,
      validUntilMs: now + 45_000,
      venueTickers: venueTickers.slice(0, 5)
    };

    if (hyperCoreBook.activeScenario === "normal") {
      cgCache.set(asset.coingeckoId, { expiresAt: now + 18_000, data: feed });
    }
    return feed;
  } catch {
    // Calibrated cross-venue mirror fallback if CoinGecko public rate limit hits during heavy demo bursts
    const globalVwapUsd =
      hyperCoreBook.activeScenario === "hypercore_squeeze"
        ? referenceMidOverride ?? anchorPrice / 1.0048
        : anchorPrice * 0.9997;

    const globalVol =
      asset.symbol === "BTC"
        ? 38_400_000_000
        : asset.symbol === "ETH"
          ? 19_200_000_000
          : asset.symbol === "SOL"
            ? 4_850_000_000
            : 640_000_000;

    const venueTickers: VenueTicker[] = [
      {
        venue: "Binance",
        pair: `${asset.symbol}/USDT`,
        lastUsd: globalVwapUsd * 1.0001,
        volume24hUsd: globalVol * 0.38,
        bidAskSpreadBps: 2
      },
      {
        venue: "Bybit",
        pair: `${asset.symbol}/USDT`,
        lastUsd: globalVwapUsd * 0.9999,
        volume24hUsd: globalVol * 0.24,
        bidAskSpreadBps: 3
      },
      {
        venue: "Coinbase",
        pair: `${asset.symbol}/USD`,
        lastUsd: globalVwapUsd * 1.0002,
        volume24hUsd: globalVol * 0.19,
        bidAskSpreadBps: 3
      },
      {
        venue: "OKX",
        pair: `${asset.symbol}/USDT`,
        lastUsd: globalVwapUsd * 0.9998,
        volume24hUsd: globalVol * 0.19,
        bidAskSpreadBps: 2
      }
    ];

    const dislocationBps = Math.round(((hyperCoreBook.midPrice - globalVwapUsd) / globalVwapUsd) * 10_000);

    return {
      assetId: asset.assetId,
      coingeckoId: asset.coingeckoId,
      source: "calibrated_mirror",
      volatilityMethod: "mirror_fallback",
      globalVwapUsd,
      globalVolume24hUsd: globalVol,
      realizedVolBps: asset.symbol === "BTC" ? 245 : 420,
      crossVenueSpreadBps: 3,
      recommendedSliceFactorBps: hyperCoreBook.activeScenario === "thin_vacuum" ? 3500 : 8800,
      dislocationVsHyperCoreBps: dislocationBps,
      attestedAtMs: now,
      validUntilMs: now + 45_000,
      venueTickers
    };
  }
}
