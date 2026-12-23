"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp
} from "lightweight-charts";
import { ChartBar, ChartLineUp, ListBullets, Pulse } from "@phosphor-icons/react";
import type { AnomalyScenario, BookLevel } from "@/lib/market-data";
import type { ChartInterval, LiveTradePrint, OhlcCandle } from "@/lib/useLiveMarket";

interface LiveChartsProps {
  symbol: string;
  priceDecimals: number;
  interval: ChartInterval;
  onIntervalChange: (next: ChartInterval) => void;
  candles: OhlcCandle[];
  candlesKey?: string;
  candlesLoading: boolean;
  midPrice: number;
  bids: BookLevel[];
  asks: BookLevel[];
  globalVwapUsd: number;
  arrivalMidUsd?: number;
  achievedVwapUsd?: number;
  maxSlippageBps: number;
  isBuy: boolean;
  mandateSize: number;
  maxDepthParticipationBps: number;
  scenario: AnomalyScenario;
  trades: LiveTradePrint[];
  wsStatus: "connecting" | "live" | "polling";
}

type ChartTab = "price" | "depth" | "slippage";

const INTERVALS: ChartInterval[] = ["1m", "5m", "15m", "1h"];

function fmtPx(px: number, dec: number): string {
  return px.toLocaleString(undefined, {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec
  });
}

export function LiveCharts({
  symbol,
  priceDecimals,
  interval,
  onIntervalChange,
  candles,
  candlesKey,
  candlesLoading,
  midPrice,
  bids,
  asks,
  globalVwapUsd,
  arrivalMidUsd,
  achievedVwapUsd,
  maxSlippageBps,
  isBuy,
  mandateSize,
  maxDepthParticipationBps,
  scenario,
  trades,
  wsStatus
}: LiveChartsProps) {
  const [tab, setTab] = useState<ChartTab>("price");
  const [showTape, setShowTape] = useState(false);
  const [hoverOhlc, setHoverOhlc] = useState<OhlcCandle | null>(null);

  // Refs for lightweight-charts v5
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const lastCandleKeyRef = useRef<string>("");
  const lastCandleCountRef = useRef<number>(0);
  const lastIntervalRef = useRef<ChartInterval>(interval);
  const lastSymbolRef = useRef<string>(symbol);

  // Mount & manage lightweight-charts instance
  useEffect(() => {
    if (tab !== "price" || !containerRef.current) return;

    const el = containerRef.current;
    const chart = createChart(el, {
      width: el.clientWidth || 640,
      height: 410,
      layout: {
        background: { type: ColorType.Solid, color: "#080b10" },
        textColor: "#8e96a4",
        fontFamily: "var(--font-geist-mono), monospace",
        fontSize: 11
      },
      grid: {
        vertLines: { color: "rgba(30, 38, 54, 0.55)" },
        horzLines: { color: "rgba(30, 38, 54, 0.55)" }
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#3b82f6", width: 1, style: LineStyle.Dashed, labelBackgroundColor: "#1d4ed8" },
        horzLine: { color: "#3b82f6", width: 1, style: LineStyle.Dashed, labelBackgroundColor: "#1d4ed8" }
      },
      rightPriceScale: {
        borderColor: "#1e2636",
        scaleMargins: { top: 0.12, bottom: 0.24 }
      },
      timeScale: {
        borderColor: "#1e2636",
        timeVisible: true,
        secondsVisible: interval === "1m"
      },
      handleScroll: true,
      handleScale: true
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#22c55e",
      downColor: "#ef4444",
      borderUpColor: "#22c55e",
      borderDownColor: "#ef4444",
      wickUpColor: "#22c55e",
      wickDownColor: "#ef4444",
      priceFormat: {
        type: "price",
        precision: priceDecimals,
        minMove: Number((1 / Math.pow(10, priceDecimals)).toFixed(priceDecimals))
      }
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: ""
    });
    volSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 }
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverOhlc(null);
        return;
      }
      const cData = param.seriesData.get(candleSeries) as any;
      const vData = param.seriesData.get(volSeries) as any;
      if (cData && typeof cData.open === "number") {
        setHoverOhlc({
          time: Number(param.time),
          open: cData.open,
          high: cData.high,
          low: cData.low,
          close: cData.close,
          volume: vData?.value ?? 0
        });
      }
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;
    priceLinesRef.current = [];
    lastCandleCountRef.current = 0;
    lastCandleKeyRef.current = "";

    const resizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 100) {
          chart.applyOptions({ width: w });
        }
      }
    });
    resizeObs.observe(el);

    return () => {
      resizeObs.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volSeriesRef.current = null;
      priceLinesRef.current = [];
    };
  }, [tab, symbol, interval, priceDecimals]);

  // Push historical & live-ticked candles smoothly into chart (guaranteed reset on coin/interval switch!)
  useEffect(() => {
    if (tab !== "price" || !candleSeriesRef.current || !volSeriesRef.current) return;

    if (candles.length === 0) {
      candleSeriesRef.current.setData([]);
      volSeriesRef.current.setData([]);
      lastCandleCountRef.current = 0;
      lastCandleKeyRef.current = "";
      return;
    }

    const incomingKey = candlesKey ?? `${symbol}:${interval}:${candles[0].time}`;
    const shouldFullReset =
      lastCandleCountRef.current === 0 ||
      lastCandleKeyRef.current !== incomingKey ||
      lastIntervalRef.current !== interval ||
      lastSymbolRef.current !== symbol ||
      Math.abs(candles.length - lastCandleCountRef.current) > 2;

    if (shouldFullReset) {
      candleSeriesRef.current.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close
        }))
      );
      volSeriesRef.current.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? "rgba(34, 197, 94, 0.28)" : "rgba(239, 68, 68, 0.28)"
        }))
      );
      chartRef.current?.timeScale().fitContent();
      lastIntervalRef.current = interval;
      lastSymbolRef.current = symbol;
      lastCandleKeyRef.current = incomingKey;
    } else {
      const last = candles[candles.length - 1];
      candleSeriesRef.current.update({
        time: last.time as UTCTimestamp,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close
      });
      volSeriesRef.current.update({
        time: last.time as UTCTimestamp,
        value: last.volume,
        color: last.close >= last.open ? "rgba(34, 197, 94, 0.28)" : "rgba(239, 68, 68, 0.28)"
      });
    }
    lastCandleCountRef.current = candles.length;
  }, [tab, candles, candlesKey, interval, symbol]);

  // Overlay Vernier execution reference price lines (CoinGecko VWAP, Arrival Mid, Achieved VWAP, Slippage Guard)
  useEffect(() => {
    if (tab !== "price" || !candleSeriesRef.current) return;
    const series = candleSeriesRef.current;

    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // Ignore stale line removal
      }
    }
    const nextLines: IPriceLine[] = [];

    if (globalVwapUsd > 0) {
      nextLines.push(
        series.createPriceLine({
          price: globalVwapUsd,
          color: "#3b82f6",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "CG VWAP"
        })
      );
    }

    if (arrivalMidUsd && arrivalMidUsd > 0) {
      nextLines.push(
        series.createPriceLine({
          price: arrivalMidUsd,
          color: "#e2e8f0",
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: "Arrival"
        })
      );
      const guardPx = isBuy
        ? arrivalMidUsd * (1 + maxSlippageBps / 10_000)
        : arrivalMidUsd * (1 - maxSlippageBps / 10_000);
      nextLines.push(
        series.createPriceLine({
          price: guardPx,
          color: "#f59e0b",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "Guard"
        })
      );
    }

    if (achievedVwapUsd && achievedVwapUsd > 0) {
      nextLines.push(
        series.createPriceLine({
          price: achievedVwapUsd,
          color: "#22c55e",
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: "Fill VWAP"
        })
      );
    }

    priceLinesRef.current = nextLines;
  }, [tab, globalVwapUsd, arrivalMidUsd, achievedVwapUsd, maxSlippageBps, isBuy, symbol, interval]);

  // Compute cumulative depth chart points
  const depthGeometry = useMemo(() => {
    const sortedBids = [...bids].sort((a, b) => b.price - a.price);
    const sortedAsks = [...asks].sort((a, b) => a.price - b.price);
    if (sortedBids.length === 0 || sortedAsks.length === 0) return null;

    let cumBid = 0;
    const bidPts = sortedBids.map((l) => {
      cumBid += l.notionalUsd;
      return { price: l.price, cumUsd: cumBid };
    });
    let cumAsk = 0;
    const askPts = sortedAsks.map((l) => {
      cumAsk += l.notionalUsd;
      return { price: l.price, cumUsd: cumAsk };
    });

    const minPx = sortedBids[sortedBids.length - 1].price;
    const maxPx = sortedAsks[sortedAsks.length - 1].price;
    const maxUsd = Math.max(1, cumBid, cumAsk);
    const W = 640;
    const H = 260;
    const padX = 28;
    const padY = 20;

    const sx = (px: number) => padX + ((px - minPx) / Math.max(1e-9, maxPx - minPx)) * (W - padX * 2);
    const sy = (usd: number) => H - padY - (usd / maxUsd) * (H - padY * 2);

    // Bid step-area path (from mid leftwards)
    let bidLine = `M ${sx(bidPts[0].price).toFixed(1)} ${sy(0).toFixed(1)}`;
    for (const p of bidPts) {
      bidLine += ` L ${sx(p.price).toFixed(1)} ${sy(p.cumUsd).toFixed(1)}`;
    }
    const bidArea = `${bidLine} L ${sx(bidPts[bidPts.length - 1].price).toFixed(1)} ${sy(0).toFixed(1)} Z`;

    // Ask step-area path (from mid rightwards)
    let askLine = `M ${sx(askPts[0].price).toFixed(1)} ${sy(0).toFixed(1)}`;
    for (const p of askPts) {
      askLine += ` L ${sx(p.price).toFixed(1)} ${sy(p.cumUsd).toFixed(1)}`;
    }
    const askArea = `${askLine} L ${sx(askPts[askPts.length - 1].price).toFixed(1)} ${sy(0).toFixed(1)} Z`;

    return { W, H, padX, padY, minPx, maxPx, maxUsd, midX: sx(midPrice), bidLine, bidArea, askLine, askArea, cumBid, cumAsk };
  }, [bids, asks, midPrice]);

  // Compute Slippage Impact Curve (Market Sweep vs Vernier Iceberg)
  const slippageGeometry = useMemo(() => {
    const sideLadder = isBuy ? asks : bids;
    const baseSize = Math.max(0.01, mandateSize);
    const mults = [0.25, 0.5, 0.75, 1.0, 1.35, 1.75, 2.15, 2.5];

    const calcSweepBps = (sz: number) => {
      if (sideLadder.length === 0 || midPrice <= 0) return 0;
      let rem = sz;
      let notional = 0;
      let lastPx = midPrice;
      let totalVis = 0;
      for (const l of sideLadder) {
        totalVis += l.size;
        lastPx = l.price;
        const take = Math.min(rem, l.size);
        notional += take * l.price;
        rem -= take;
        if (rem <= 0) break;
      }
      if (rem > 0) {
        const ref = Math.max(totalVis, sz * 0.15);
        const tailBps = Math.min(600, 22 + (rem / ref) * 32);
        notional += rem * lastPx * (isBuy ? 1 + tailBps / 10_000 : 1 - tailBps / 10_000);
      }
      const vwap = notional / sz;
      return Math.max(1, (Math.abs(vwap - midPrice) / midPrice) * 10_000);
    };

    const topDepth = Math.max(0.01, sideLadder.reduce((a, b) => a + b.size, 0));
    const sliceCap = Math.max(baseSize * 0.05, (topDepth * maxDepthParticipationBps) / 10_000);

    const points = mults.map((m) => {
      const sz = baseSize * m;
      const sweepBps = calcSweepBps(sz);
      const vernierBps = Math.min(sweepBps * 0.72, Math.max(1.5, calcSweepBps(Math.min(sz, sliceCap)) * 1.12));
      return { mult: m, size: sz, sweepBps, vernierBps };
    });

    const maxBps = Math.max(20, ...points.map((p) => p.sweepBps)) * 1.12;
    const W = 640;
    const H = 260;
    const padL = 44;
    const padR = 24;
    const padT = 22;
    const padB = 34;

    const sx = (idx: number) => padL + (idx / (points.length - 1)) * (W - padL - padR);
    const sy = (bps: number) => H - padB - (bps / maxBps) * (H - padT - padB);

    const sweepPath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${sx(i).toFixed(1)} ${sy(p.sweepBps).toFixed(1)}`).join(" ");
    const vernierPath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${sx(i).toFixed(1)} ${sy(p.vernierBps).toFixed(1)}`).join(" ");

    return { W, H, padL, padR, padT, padB, maxBps, points, sx, sy, sweepPath, vernierPath };
  }, [asks, bids, isBuy, mandateSize, maxDepthParticipationBps, midPrice]);

  const activeCandle = hoverOhlc ?? (candles.length > 0 ? candles[candles.length - 1] : null);
  const candleChangePct = activeCandle && activeCandle.open > 0 ? ((activeCandle.close - activeCandle.open) / activeCandle.open) * 100 : 0;

  return (
    <div
      data-tour="live-charts"
      className="panel-obsidian rounded-2xl p-4 flex flex-col gap-3"
    >
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-full bg-[#080b10] border border-[#1e2636]">
            <button
              type="button"
              onClick={() => setTab("price")}
              className={`inline-flex items-center gap-1.5 py-1 px-3 rounded-full caption-3 transition-colors duration-300 ease-vernier ${
                tab === "price" ? "bg-[#2563eb] text-white" : "text-[#8e96a4] hover:text-white"
              }`}
            >
              <ChartLineUp size={14} weight="bold" aria-hidden="true" />
              <span>Price & execution</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("depth")}
              className={`inline-flex items-center gap-1.5 py-1 px-3 rounded-full caption-3 transition-colors duration-300 ease-vernier ${
                tab === "depth" ? "bg-[#2563eb] text-white" : "text-[#8e96a4] hover:text-white"
              }`}
            >
              <ChartBar size={14} weight="bold" aria-hidden="true" />
              <span>Depth ladder</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("slippage")}
              className={`inline-flex items-center gap-1.5 py-1 px-3 rounded-full caption-3 transition-colors duration-300 ease-vernier ${
                tab === "slippage" ? "bg-[#2563eb] text-white" : "text-[#8e96a4] hover:text-white"
              }`}
            >
              <Pulse size={14} weight="bold" aria-hidden="true" />
              <span>Slippage curve</span>
            </button>
          </div>

          {tab === "price" && (
            <div className="inline-flex items-center p-1 rounded-full bg-[#080b10] border border-[#1e2636]">
              {INTERVALS.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onIntervalChange(tf)}
                  className={`py-0.5 px-2.5 rounded-full caption-4 font-mono transition-colors duration-300 ease-vernier ${
                    interval === tf ? "bg-[#1e293b] text-white" : "text-[#8e96a4] hover:text-white"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 py-1 px-2.5 rounded-full bg-[#080b10] border border-[#1e2636] caption-5 font-mono text-[#8e96a4]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                wsStatus === "live" ? "bg-[#22c55e]" : "bg-[#f59e0b]"
              }`}
            />
            {wsStatus === "live" ? "LIVE WS" : wsStatus === "connecting" ? "CONNECTING" : "POLLING"}
          </span>

          <button
            type="button"
            onClick={() => setShowTape((v) => !v)}
            className={`inline-flex items-center gap-1.5 py-1 px-2.5 rounded-full border caption-4 font-mono transition-colors duration-300 ease-vernier ${
              showTape
                ? "bg-[#2563eb]/20 border-[#3b82f6]/60 text-white"
                : "bg-[#080b10] border-[#1e2636] text-[#8e96a4] hover:text-white"
            }`}
          >
            <ListBullets size={13} aria-hidden="true" />
            <span>Tape</span>
          </button>
        </div>
      </div>

      {/* Live OHLC Crosshair Legend Bar */}
      {tab === "price" && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 caption-4 font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-3 text-[#8e96a4]">
            <span className="text-white font-semibold">{symbol}-PERP</span>
            {activeCandle ? (
              <>
                <span>
                  O <span className="text-white">{fmtPx(activeCandle.open, priceDecimals)}</span>
                </span>
                <span>
                  H <span className="text-[#22c55e]">{fmtPx(activeCandle.high, priceDecimals)}</span>
                </span>
                <span>
                  L <span className="text-[#ef4444]">{fmtPx(activeCandle.low, priceDecimals)}</span>
                </span>
                <span>
                  C{" "}
                  <span className={candleChangePct >= 0 ? "text-[#22c55e]" : "text-[#ef4444]"}>
                    {fmtPx(activeCandle.close, priceDecimals)} ({candleChangePct >= 0 ? "+" : ""}
                    {candleChangePct.toFixed(2)}%)
                  </span>
                </span>
              </>
            ) : (
              <span>{candlesLoading ? "Loading HyperCore candles..." : "Awaiting live candle feed"}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 caption-5 text-[#8e96a4]">
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3 bg-[#3b82f6]" /> CG VWAP
            </span>
            {arrivalMidUsd ? (
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 bg-[#e2e8f0]" /> Arrival
              </span>
            ) : null}
            {achievedVwapUsd ? (
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 bg-[#22c55e]" /> Fill VWAP
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Main Chart Body + Optional Real-Time Trade Tape */}
      <div className={`grid gap-3 ${showTape ? "grid-cols-1 xl:grid-cols-12" : "grid-cols-1"}`}>
        <div
          className={`relative rounded-xl overflow-hidden bg-[#080b10] border border-[#1e2636] ${
            showTape ? "xl:col-span-9" : ""
          }`}
        >
          {tab === "price" && (
            <div className="relative">
              <div ref={containerRef} className="w-full h-[410px]" />
              {candlesLoading && candles.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#080b10]/85">
                  <span className="caption-3 font-mono text-[#8e96a4]">
                    Streaming {symbol} {interval} candles from HyperCore...
                  </span>
                </div>
              )}
            </div>
          )}

          {tab === "depth" && depthGeometry && (
            <div className="p-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between caption-4 font-mono">
                <span className="text-[#22c55e]">
                  Top 5 Bids ${Math.round(depthGeometry.cumBid).toLocaleString()}
                </span>
                {scenario === "spoof_wall" && (
                  <span className="py-0.5 px-2 rounded-full bg-[#f59e0b]/20 border border-[#f59e0b]/50 text-[#fcd34d] caption-5">
                    $1.5M spoof wall injected · Vernier clamps to 3 block min
                  </span>
                )}
                <span className="text-[#ef4444]">
                  Top 5 Asks ${Math.round(depthGeometry.cumAsk).toLocaleString()}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${depthGeometry.W} ${depthGeometry.H}`}
                className="w-full h-[258px]"
                role="img"
                aria-label={`${symbol} cumulative order book depth chart`}
              >
                <defs>
                  <linearGradient id="bidDepthGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22c55e" stopOpacity="0.42" />
                    <stop offset="100%" stopColor="#22c55e" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id="askDepthGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ef4444" stopOpacity="0.42" />
                    <stop offset="100%" stopColor="#ef4444" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                {[0.25, 0.5, 0.75].map((f) => {
                  const y = depthGeometry.padY + f * (depthGeometry.H - depthGeometry.padY * 2);
                  return (
                    <line
                      key={f}
                      x1={depthGeometry.padX}
                      x2={depthGeometry.W - depthGeometry.padX}
                      y1={y}
                      y2={y}
                      stroke="#1e2636"
                      strokeDasharray="3 4"
                    />
                  );
                })}
                <path d={depthGeometry.bidArea} fill="url(#bidDepthGrad)" />
                <path d={depthGeometry.bidLine} fill="none" stroke="#22c55e" strokeWidth="2" />
                <path d={depthGeometry.askArea} fill="url(#askDepthGrad)" />
                <path d={depthGeometry.askLine} fill="none" stroke="#ef4444" strokeWidth="2" />
                <line
                  x1={depthGeometry.midX}
                  x2={depthGeometry.midX}
                  y1={depthGeometry.padY}
                  y2={depthGeometry.H - depthGeometry.padY}
                  stroke="#3b82f6"
                  strokeDasharray="4 4"
                />
                <text
                  x={depthGeometry.midX}
                  y={14}
                  textAnchor="middle"
                  fill="#60a5fa"
                  fontSize="11"
                  fontFamily="var(--font-geist-mono), monospace"
                >
                  MID ${fmtPx(midPrice, priceDecimals)}
                </text>
                <text
                  x={depthGeometry.padX}
                  y={depthGeometry.H - 4}
                  fill="#8e96a4"
                  fontSize="10"
                  fontFamily="var(--font-geist-mono), monospace"
                >
                  ${fmtPx(depthGeometry.minPx, priceDecimals)}
                </text>
                <text
                  x={depthGeometry.W - depthGeometry.padX}
                  y={depthGeometry.H - 4}
                  textAnchor="end"
                  fill="#8e96a4"
                  fontSize="10"
                  fontFamily="var(--font-geist-mono), monospace"
                >
                  ${fmtPx(depthGeometry.maxPx, priceDecimals)}
                </text>
              </svg>
            </div>
          )}

          {tab === "slippage" && (
            <div className="p-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between caption-4 font-mono">
                <span className="inline-flex items-center gap-2 text-[#ef4444]">
                  <span className="h-0.5 w-3 bg-[#ef4444]" /> Single market sweep (bps)
                </span>
                <span className="inline-flex items-center gap-2 text-[#3b82f6]">
                  <span className="h-0.5 w-3 bg-[#3b82f6]" /> Vernier depth calibrated iceberg (bps)
                </span>
              </div>
              <svg
                viewBox={`0 0 ${slippageGeometry.W} ${slippageGeometry.H}`}
                className="w-full h-[258px]"
                role="img"
                aria-label="Execution slippage comparison curve"
              >
                {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                  const bpsVal = Math.round(slippageGeometry.maxBps * (1 - f));
                  const y =
                    slippageGeometry.padT +
                    f * (slippageGeometry.H - slippageGeometry.padT - slippageGeometry.padB);
                  return (
                    <g key={f}>
                      <line
                        x1={slippageGeometry.padL}
                        x2={slippageGeometry.W - slippageGeometry.padR}
                        y1={y}
                        y2={y}
                        stroke="#1e2636"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={slippageGeometry.padL - 8}
                        y={y + 3}
                        textAnchor="end"
                        fill="#8e96a4"
                        fontSize="10"
                        fontFamily="var(--font-geist-mono), monospace"
                      >
                        {bpsVal}
                      </text>
                    </g>
                  );
                })}
                <path d={slippageGeometry.sweepPath} fill="none" stroke="#ef4444" strokeWidth="2.5" />
                <path d={slippageGeometry.vernierPath} fill="none" stroke="#3b82f6" strokeWidth="2.5" />
                {slippageGeometry.points.map((p, i) => (
                  <g key={p.mult}>
                    <circle
                      cx={slippageGeometry.sx(i)}
                      cy={slippageGeometry.sy(p.sweepBps)}
                      r={p.mult === 1 ? 5 : 3}
                      fill="#ef4444"
                    />
                    <circle
                      cx={slippageGeometry.sx(i)}
                      cy={slippageGeometry.sy(p.vernierBps)}
                      r={p.mult === 1 ? 5 : 3}
                      fill="#3b82f6"
                    />
                    {p.mult === 1 && (
                      <>
                        <text
                          x={slippageGeometry.sx(i)}
                          y={Math.max(14, slippageGeometry.sy(p.sweepBps) - 10)}
                          textAnchor="middle"
                          fill="#fca5a5"
                          fontSize="10"
                          fontWeight="600"
                          fontFamily="var(--font-geist-mono), monospace"
                        >
                          {Math.round(p.sweepBps)} bps
                        </text>
                        <text
                          x={slippageGeometry.sx(i)}
                          y={Math.max(14, slippageGeometry.sy(p.vernierBps) - 10)}
                          textAnchor="middle"
                          fill="#93c5fd"
                          fontSize="10"
                          fontWeight="600"
                          fontFamily="var(--font-geist-mono), monospace"
                        >
                          {p.vernierBps.toFixed(1)} bps
                        </text>
                      </>
                    )}
                    <text
                      x={slippageGeometry.sx(i)}
                      y={slippageGeometry.H - 12}
                      textAnchor="middle"
                      fill={p.mult === 1 ? "#ffffff" : "#8e96a4"}
                      fontSize="10"
                      fontFamily="var(--font-geist-mono), monospace"
                    >
                      {p.mult}x
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          )}
        </div>

        {/* Optional Real-Time HyperCore Trade Tape */}
        {showTape && (
          <div className="xl:col-span-3 rounded-xl bg-[#080b10] border border-[#1e2636] p-2.5 flex flex-col gap-1.5 max-h-[300px]">
            <div className="flex items-center justify-between px-1 pb-1 border-b border-[#1e2636]">
              <span className="caption-4 font-mono text-white">Live tape</span>
              <span className="caption-5 font-mono text-[#8e96a4]">{symbol}</span>
            </div>
            <div className="flex flex-col gap-0.5 overflow-y-auto vernier-scroll pr-1">
              {trades.length === 0 ? (
                <p className="caption-5 text-[#8e96a4] p-2">Awaiting HyperCore trade prints...</p>
              ) : (
                trades.map((t) => (
                  <div
                    key={t.id}
                    className="grid grid-cols-3 caption-5 font-mono tabular-nums py-0.5 px-1 rounded hover:bg-[#111722]"
                  >
                    <span className={t.side === "B" ? "text-[#22c55e]" : "text-[#ef4444]"}>
                      {fmtPx(t.price, priceDecimals)}
                    </span>
                    <span className="text-right text-white">
                      {t.size.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>
                    <span className="text-right text-[#8e96a4]">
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
          </div>
        )}
      </div>
    </div>
  );
}
