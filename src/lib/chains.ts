import { defineChain } from "viem";

export const ELYSIUM_SYSTEM_ADDRESSES = {
  arbSys: "0x0000000000000000000000000000000000000064",
  el1Read: "0x0000000000000000000000000000000000000800",
  coreWriter: "0x0000000000000000000000000000000000000801"
} as const;

export const elysiumTestnet = defineChain({
  id: 99801,
  name: "Elysium Testnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://testnet-rpc.elysium.kinetiq.xyz"] }
  },
  blockExplorers: {
    default: { name: "Elysium Testnet Explorer", url: "https://elysium.kinetiq.xyz/testnet-explorer" }
  }
});

export const elysiumMainnet = defineChain({
  id: 99901,
  name: "Elysium Mainnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc.elysium.kinetiq.xyz"] }
  },
  blockExplorers: {
    default: { name: "Elysium Explorer", url: "https://elysium.kinetiq.xyz/explorer" }
  }
});

export interface SupportedAsset {
  assetId: number;
  symbol: "HYPE" | "BTC" | "ETH" | "SOL";
  name: string;
  hyperliquidCoin: string;
  coingeckoId: string;
  defaultMandateSize: number;
  defaultMinSlice: number;
  defaultMaxSlice: number;
  priceDecimals: number;
  sizeDecimals: number;
  fallbackMidUsd: number;
}

export const SUPPORTED_ASSETS: SupportedAsset[] = [
  {
    assetId: 0,
    symbol: "HYPE",
    name: "Hyperliquid",
    hyperliquidCoin: "HYPE",
    coingeckoId: "hyperliquid",
    defaultMandateSize: 8500,
    defaultMinSlice: 150,
    defaultMaxSlice: 2200,
    priceDecimals: 3,
    sizeDecimals: 1,
    fallbackMidUsd: 28.64
  },
  {
    assetId: 1,
    symbol: "BTC",
    name: "Bitcoin",
    hyperliquidCoin: "BTC",
    coingeckoId: "bitcoin",
    defaultMandateSize: 3.6,
    defaultMinSlice: 0.08,
    defaultMaxSlice: 0.95,
    priceDecimals: 1,
    sizeDecimals: 3,
    fallbackMidUsd: 97420.5
  },
  {
    assetId: 2,
    symbol: "ETH",
    name: "Ethereum",
    hyperliquidCoin: "ETH",
    coingeckoId: "ethereum",
    defaultMandateSize: 85,
    defaultMinSlice: 2,
    defaultMaxSlice: 22,
    priceDecimals: 2,
    sizeDecimals: 2,
    fallbackMidUsd: 3428.4
  },
  {
    assetId: 3,
    symbol: "SOL",
    name: "Solana",
    hyperliquidCoin: "SOL",
    coingeckoId: "solana",
    defaultMandateSize: 1400,
    defaultMinSlice: 30,
    defaultMaxSlice: 360,
    priceDecimals: 2,
    sizeDecimals: 1,
    fallbackMidUsd: 194.25
  }
];

export function getAssetById(assetId: number): SupportedAsset {
  return SUPPORTED_ASSETS.find((a) => a.assetId === assetId) ?? SUPPORTED_ASSETS[0];
}

export function getAssetBySymbol(symbol: string): SupportedAsset {
  return (
    SUPPORTED_ASSETS.find((a) => a.symbol.toUpperCase() === symbol.toUpperCase()) ?? SUPPORTED_ASSETS[0]
  );
}

export const E8 = 100_000_000n;

export function toE8(val: number): bigint {
  return BigInt(Math.round(val * 1e8));
}

export function fromE8(val: bigint | string | number): number {
  const b = typeof val === "bigint" ? val : BigInt(val);
  return Number(b) / 1e8;
}
