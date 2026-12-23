"use client";

import { useEffect, useRef, useState } from "react";
import { getAssetById, SUPPORTED_ASSETS, toE8 } from "./chains";
import type { BookLevel } from "./market-data";

export type ChartInterval = "1m" | "5m" | "15m" | "1h";

export interface OhlcCandle {
  time: number; // unix seconds for lightweight-charts
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LiveAssetContext {
  symbol: string;
  midPrice: number;
  markPrice: number;
  prevDayPx: number;
  change24hPct: number;
  fundingRatePct: number;
  openInterestUsd: number;
  dayVolumeUsd: number;
  tickDir: "up" | "down" | "flat";
  updatedAtMs: number;
}

export interface LiveTradePrint {
  id: string;
  price: number;
  size: number;
  side: "B" | "A";
  timeMs: number;
}

export interface LiveWsBook {
  symbol: string;
  midPrice: number;
  spreadBps: number;
  hcTimestampMs: number;
  bids: BookLevel[];
  asks: BookLevel[];
  fullBids: BookLevel[];
  fullAsks: BookLevel[];
}

const INTERVAL_MS: Record<ChartInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000
};

function buildInitialContexts(): Record<string, LiveAssetContext> {
  const map: Record<string, LiveAssetContext> = {};
  for (const a of SUPPORTED_ASSETS) {
    map[a.symbol] = {
      symbol: a.symbol,
      midPrice: a.fallbackMidUsd,
      markPrice: a.fallbackMidUsd,
      prevDayPx: a.fallbackMidUsd * 0.97,
      change24hPct: 0,
      fundingRatePct: 0.0012,
      openInterestUsd: 0,
      dayVolumeUsd: 0,
      tickDir: "flat",
      updatedAtMs: 0
    };
  }
  return map;
}

export function useLiveMarket(assetId: number, interval: ChartInterval = "5m") {
  const asset = getAssetById(assetId);
  const coin = asset.hyperliquidCoin;

  const [wsStatus, setWsStatus] = useState<"connecting" | "live" | "polling">("connecting");
  const [contexts, setContexts] = useState<Record<string, LiveAssetContext>>(buildInitialContexts);
  const [candlesState, setCandlesState] = useState<{
    coin: string;
    interval: ChartInterval;
    items: OhlcCandle[];
  }>({ coin, interval, items: [] });
  const [candlesLoading, setCandlesLoading] = useState(true);
  const [liveBook, setLiveBook] = useState<LiveWsBook | null>(null);
  const [trades, setTrades] = useState<LiveTradePrint[]>([]);
  const [lastTickMs, setLastTickMs] = useState<number>(0);

  const prevMidsRef = useRef<Record<string, number>>({});
  const intervalRef = useRef<ChartInterval>(interval);
  intervalRef.current = interval;
  const coinRef = useRef<string>(coin);
  coinRef.current = coin;

  // 1. Fetch Hyperliquid metaAndAssetCtxs (24h change, funding, OI, 24h volume)
  useEffect(() => {
    let active = true;
    const loadContexts = async () => {
      try {
        const res = await fetch("https://api.hyperliquid.xyz/info", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "metaAndAssetCtxs" }),
          cache: "no-store"
        });
        if (!res.ok) return;
        const json = await res.json();
        const universe: Array<{ name: string }> = json?.[0]?.universe ?? [];
        const assetCtxs: Array<any> = json?.[1] ?? [];
        if (!active || universe.length === 0) return;

        setContexts((prev) => {
          const next = { ...prev };
          for (const a of SUPPORTED_ASSETS) {
            const idx = universe.findIndex((u) => u.name === a.hyperliquidCoin);
            if (idx === -1 || !assetCtxs[idx]) continue;
            const c = assetCtxs[idx];
            const mark = Number(c.markPx ?? c.midPx ?? prev[a.symbol].midPrice);
            const mid = Number(c.midPx ?? mark);
            const prevDay = Number(c.prevDayPx ?? mark);
            const change24hPct = prevDay > 0 ? ((mark - prevDay) / prevDay) * 100 : 0;
            const fundingRatePct = Number(c.funding ?? 0) * 100;
            const oiUsd = Number(c.openInterest ?? 0) * mark;
            const dayVolUsd = Number(c.dayNtlVlm ?? 0);

            if (!prevMidsRef.current[a.symbol]) {
              prevMidsRef.current[a.symbol] = mid;
            }
            next[a.symbol] = {
              ...prev[a.symbol],
              midPrice: mid > 0 ? mid : prev[a.symbol].midPrice,
              markPrice: mark > 0 ? mark : prev[a.symbol].markPrice,
              prevDayPx: prevDay,
              change24hPct,
              fundingRatePct,
              openInterestUsd: oiUsd,
              dayVolumeUsd: dayVolUsd,
              updatedAtMs: Date.now()
            };
          }
          return next;
        });
      } catch {
        // Ignore transient fetch errors; WS/retry keeps values fresh
      }
    };

    loadContexts();
    const timer = setInterval(loadContexts, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // 2. Fetch historical OHLCV candles whenever coin or timeframe changes
  useEffect(() => {
    let active = true;
    const requestedCoin = coin;
    const requestedInterval = interval;
    setCandlesLoading(true);
    // Immediately clear stale candles from previous coin/timeframe so charts never mix assets
    setCandlesState({ coin: requestedCoin, interval: requestedInterval, items: [] });

    const loadCandles = async () => {
      try {
        const now = Date.now();
        const count = 96;
        const startTime = now - INTERVAL_MS[requestedInterval] * count;
        const res = await fetch("https://api.hyperliquid.xyz/info", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "candleSnapshot",
            req: {
              coin: requestedCoin,
              interval: requestedInterval,
              startTime,
              endTime: now
            }
          }),
          cache: "no-store"
        });
        if (!res.ok) throw new Error(`candleSnapshot HTTP ${res.status}`);
        const raw: any[] = await res.json();
        if (!active || !Array.isArray(raw) || raw.length === 0) return;

        // Deduplicate & sort strictly ascending by unix timestamp (lightweight-charts requirement)
        const byTime = new Map<number, OhlcCandle>();
        for (const c of raw) {
          const time = Math.floor(Number(c.t) / 1000);
          const close = Number(c.c);
          if (time > 0 && close > 0) {
            byTime.set(time, {
              time,
              open: Number(c.o),
              high: Number(c.h),
              low: Number(c.l),
              close,
              volume: Number(c.v)
            });
          }
        }
        const parsed = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

        setCandlesState({ coin: requestedCoin, interval: requestedInterval, items: parsed });
      } catch {
        // Leave empty state for retry rather than showing wrong coin's candles
      } finally {
        if (active) setCandlesLoading(false);
      }
    };

    loadCandles();
    return () => {
      active = false;
    };
  }, [coin, interval]);

  // 3. Direct browser WebSocket stream to Hyperliquid L1 (allMids + l2Book + trades)
  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const applyMidTick = (symbol: string, price: number) => {
      if (!Number.isFinite(price) || price <= 0) return;
      const prev = prevMidsRef.current[symbol];
      const tickDir: "up" | "down" | "flat" =
        prev === undefined ? "flat" : price > prev ? "up" : price < prev ? "down" : "flat";
      prevMidsRef.current[symbol] = price;

      const nowMs = Date.now();
      setContexts((cur) => {
        const existing = cur[symbol];
        if (!existing) return cur;
        const change24hPct =
          existing.prevDayPx > 0 ? ((price - existing.prevDayPx) / existing.prevDayPx) * 100 : existing.change24hPct;
        return {
          ...cur,
          [symbol]: {
            ...existing,
            midPrice: price,
            change24hPct,
            tickDir: tickDir === "flat" ? existing.tickDir : tickDir,
            updatedAtMs: nowMs
          }
        };
      });

      if (symbol === coinRef.current) {
        setLastTickMs(nowMs);
        setCandlesState((prevState) => {
          if (prevState.coin !== symbol || prevState.items.length === 0) return prevState;
          const prevCandles = prevState.items;
          const bucketSec =
            Math.floor(nowMs / INTERVAL_MS[intervalRef.current]) * (INTERVAL_MS[intervalRef.current] / 1000);
          const last = prevCandles[prevCandles.length - 1];
          if (bucketSec > last.time) {
            return {
              ...prevState,
              items: [
                ...prevCandles,
                {
                  time: bucketSec,
                  open: last.close,
                  high: Math.max(last.close, price),
                  low: Math.min(last.close, price),
                  close: price,
                  volume: 0
                }
              ]
            };
          }
          if (price === last.close && price <= last.high && price >= last.low) {
            return prevState;
          }
          const updated = {
            ...last,
            high: Math.max(last.high, price),
            low: Math.min(last.low, price),
            close: price
          };
          return {
            ...prevState,
            items: [...prevCandles.slice(0, -1), updated]
          };
        });
      }
    };

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket("wss://api.hyperliquid.xyz/ws");
      } catch {
        setWsStatus("polling");
        return;
      }

      ws.onopen = () => {
        if (closed || !ws) return;
        setWsStatus("live");
        ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "allMids" } }));
        ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "l2Book", coin } }));
        ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "trades", coin } }));

        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ method: "ping" }));
          }
        }, 30_000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg?.channel === "allMids" && msg?.data?.mids) {
            const mids = msg.data.mids as Record<string, string>;
            for (const a of SUPPORTED_ASSETS) {
              const rawPx = mids[a.hyperliquidCoin];
              if (rawPx) applyMidTick(a.symbol, Number(rawPx));
            }
          } else if (msg?.channel === "l2Book" && msg?.data?.levels) {
            if (msg.data.coin !== coinRef.current) return;
            const rawBids: Array<{ px: string; sz: string }> = msg.data.levels[0] ?? [];
            const rawAsks: Array<{ px: string; sz: string }> = msg.data.levels[1] ?? [];
            if (rawBids.length >= 5 && rawAsks.length >= 5) {
              const parseLvl = (l: { px: string; sz: string }): BookLevel => {
                const price = Number(l.px);
                const size = Number(l.sz);
                return {
                  price,
                  size,
                  notionalUsd: price * size,
                  priceE8: toE8(price).toString(),
                  sizeE8: toE8(size).toString()
                };
              };
              const fullBids = rawBids.slice(0, 16).map(parseLvl);
              const fullAsks = rawAsks.slice(0, 16).map(parseLvl);
              const bids = fullBids.slice(0, 5);
              const asks = fullAsks.slice(0, 5);
              const midPrice = (bids[0].price + asks[0].price) / 2;
              const spreadBps = Math.max(1, Math.round(((asks[0].price - bids[0].price) / midPrice) * 10_000));
              setLiveBook({
                symbol: msg.data.coin,
                midPrice,
                spreadBps,
                hcTimestampMs: typeof msg.data.time === "number" ? msg.data.time : Date.now(),
                bids,
                asks,
                fullBids,
                fullAsks
              });
              applyMidTick(msg.data.coin, midPrice);
            }
          } else if (msg?.channel === "trades" && Array.isArray(msg?.data)) {
            const incoming: LiveTradePrint[] = msg.data
              .filter((t: any) => t?.coin === coinRef.current)
              .map((t: any, i: number) => ({
                id: `${t.tid ?? t.hash ?? Date.now()}-${i}`,
                price: Number(t.px),
                size: Number(t.sz),
                side: t.side === "B" ? "B" : "A",
                timeMs: Number(t.time ?? Date.now())
              }));
            if (incoming.length > 0) {
              setTrades((prev) => [...incoming.reverse(), ...prev].slice(0, 28));
            }
          }
        } catch {
          // Skip malformed frames
        }
      };

      ws.onerror = () => {
        if (!closed) setWsStatus("polling");
      };

      ws.onclose = () => {
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!closed) {
          setWsStatus("polling");
          reconnectTimer = setTimeout(connect, 3500);
        }
      };
    };

    setTrades([]);
    setLiveBook(null);
    connect();

    return () => {
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      }
    };
  }, [coin]);

  const candles =
    candlesState.coin === coin && candlesState.interval === interval ? candlesState.items : [];

  return {
    wsStatus,
    contexts,
    activeContext: contexts[coin] ?? buildInitialContexts()[coin],
    candles,
    candlesKey: `${coin}:${interval}:${candles.length > 0 ? candles[0].time : "empty"}`,
    candlesLoading,
    liveBook,
    trades,
    lastTickMs
  };
}
