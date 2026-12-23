"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle, ShieldCheck, TrendDown, WarningCircle } from "@phosphor-icons/react";
import { SUPPORTED_ASSETS } from "@/lib/chains";
import { fetchCoinGeckoRegime, fetchHyperCoreBook } from "@/lib/market-data";
import { simulatePreTradeTca, type PreTradeTcaSimulation } from "@/lib/tca";

interface MarketPreviewResponse {
  book: {
    symbol: string;
    source: string;
    midPrice: number;
    spreadBps: number;
    hcBlockNumber: number;
    top5AskDepthUsd: number;
    top5BidDepthUsd: number;
  };
  regime: {
    source: string;
    globalVwapUsd: number;
    globalVolume24hUsd: number;
    realizedVolBps: number;
    dislocationVsHyperCoreBps: number;
  };
  tca: PreTradeTcaSimulation;
}

export function HeroTcaWidget() {
  const [assetId, setAssetId] = useState(0);
  const [totalSize, setTotalSize] = useState(SUPPORTED_ASSETS[0].defaultMandateSize);
  const [data, setData] = useState<MarketPreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedAsset = SUPPORTED_ASSETS.find((a) => a.assetId === assetId) ?? SUPPORTED_ASSETS[0];

  const loadPreview = useCallback(async (targetAssetId: number, size: number) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/market?assetId=${targetAssetId}&size=${encodeURIComponent(size)}&isBuy=true&scenario=normal`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        throw new Error("Market feed returned an unexpected status.");
      }
      const json: MarketPreviewResponse = await res.json();
      setData(json);
    } catch {
      try {
        const book = await fetchHyperCoreBook(targetAssetId, "normal", true);
        const regime = await fetchCoinGeckoRegime(targetAssetId, book);
        const tca = simulatePreTradeTca({
          book,
          regime,
          isBuy: true,
          totalSize: size,
          maxSlippageBps: 45,
          maxDepthParticipationBps: 2500,
          maxSpreadBps: 25,
          maxCrossVenueDislocationBps: 28
        });
        setData({ book, regime, tca });
      } catch {
        setErrorMsg("Live market snapshot could not be loaded. Refresh or open the execution desk.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPreview(assetId, totalSize);
  }, [assetId, totalSize, loadPreview]);

  const handleAssetSwitch = (nextAssetId: number) => {
    const nextAsset = SUPPORTED_ASSETS.find((a) => a.assetId === nextAssetId) ?? SUPPORTED_ASSETS[0];
    setAssetId(nextAssetId);
    setTotalSize(nextAsset.defaultMandateSize);
  };

  // Outer card rounded-2xl (16px) with p-4 (16px) or p-3 (12px):
  // Using rounded-3xl (24px) with p-4 (16px) -> inner cards get 24 - 16 = 8px (rounded-lg) per B3 formula!
  return (
    <div className="w-full p-4 rounded-3xl bg-[#181818] border border-[#313131] flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-2 w-2 rounded-full bg-white" aria-hidden="true" />
          <span className="title-4 text-white">Live Hyperliquid L2 and CoinGecko pre trade benchmark</span>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#1F1F1F] border border-[#313131]">
          {SUPPORTED_ASSETS.map((asset) => {
            const active = asset.assetId === assetId;
            return (
              <button
                key={asset.assetId}
                type="button"
                onClick={() => handleAssetSwitch(asset.assetId)}
                className={`py-1 px-3 rounded button-xsm font-mono transition-colors duration-300 ease-vernier ${
                  active ? "bg-white text-black" : "text-[#9B9B9B] hover:text-white"
                }`}
              >
                {asset.symbol}
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg ? (
        <div className="p-4 rounded-lg bg-[#1F1F1F] border border-[#313131] flex items-center gap-3">
          <WarningCircle size={20} className="text-white shrink-0" aria-hidden="true" />
          <p className="body-6 text-[#9B9B9B]">{errorMsg}</p>
        </div>
      ) : loading && !data ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3" aria-busy="true" aria-label="Loading market data">
          <div className="h-28 rounded-lg bg-[#1F1F1F] animate-pulse" />
          <div className="h-28 rounded-lg bg-[#1F1F1F] animate-pulse" />
          <div className="h-28 rounded-lg bg-[#1F1F1F] animate-pulse" />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-4 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-1">
              <span className="caption-2 text-[#9B9B9B]">Simulated mandate size</span>
              <span className="heading-5 font-mono text-white">
                {data.tca.totalSize.toLocaleString()} {selectedAsset.symbol}
              </span>
              <span className="caption-4 font-mono text-[#9B9B9B]">
                ${Math.round(data.tca.notionalAtMidUsd).toLocaleString()} at HyperCore mid $
                {data.book.midPrice.toLocaleString(undefined, {
                  minimumFractionDigits: selectedAsset.priceDecimals,
                  maximumFractionDigits: selectedAsset.priceDecimals
                })}
              </span>
            </div>

            <div className="p-4 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="caption-2 text-[#9B9B9B]">Single market order sweep</span>
                <TrendDown size={16} className="text-[#9B9B9B]" aria-hidden="true" />
              </div>
              <span className="heading-5 font-mono text-[#9B9B9B]">
                {data.tca.naiveSweepImpactBps} bps impact
              </span>
              <span className="caption-4 font-mono text-[#9B9B9B]">
                Est. slippage loss ${Math.round(data.tca.naiveSweepSlippageCostUsd).toLocaleString()}
              </span>
            </div>

            <div className="p-4 rounded-lg bg-[#272727] border border-[#313131] flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="caption-1 text-white">Vernier sealed iceberg</span>
                <ShieldCheck size={18} weight="fill" className="text-white" aria-hidden="true" />
              </div>
              <span className="heading-5 font-mono text-white">
                Saves ${Math.round(data.tca.projectedSavingsUsd).toLocaleString()}
              </span>
              <span className="caption-4 font-mono text-white">
                {data.tca.vernierProjectedImpactBps} bps across {data.tca.estimatedChildSlices} depth slices
              </span>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#1F1F1F] border border-[#313131] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle size={16} weight="fill" className="text-white shrink-0" aria-hidden="true" />
              <span className="caption-2 text-[#9B9B9B]">
                HyperCore block{" "}
                <span className="font-mono text-white">#{data.book.hcBlockNumber.toLocaleString()}</span> ·
                Visible top 5 ask depth{" "}
                <span className="font-mono text-white">
                  ${Math.round(data.book.top5AskDepthUsd).toLocaleString()}
                </span>
              </span>
            </div>
            <span className="caption-4 font-mono text-[#9B9B9B]">
              CoinGecko global VWAP $
              {data.regime.globalVwapUsd.toLocaleString(undefined, {
                minimumFractionDigits: selectedAsset.priceDecimals,
                maximumFractionDigits: selectedAsset.priceDecimals
              })}{" "}
              ({data.regime.dislocationVsHyperCoreBps >= 0 ? "+" : ""}
              {data.regime.dislocationVsHyperCoreBps} bps vs HyperCore)
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
