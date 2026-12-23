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
  codeLabel: string;
  indexLabel: string;
  subtitle: string;
  description: string;
  specs: [string, string, string];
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
    codeLabel: "HYPE PERP",
    indexLabel: "01 — 04",
    subtitle: "HYPERCORE · EL1READ 100 MS",
    description:
      "Primary protocol buyback and treasury venue. Calibrates sealed slices against live HyperCore order book persistence with CoinGecko cross venue circuit protection.",
    specs: ["SEALED COMMIT", "3-BLOCK RING", "IOC LIMIT"],
    hyperliquidCoin: "HYPE",
    coingeckoId: "hyperliquid",
    defaultMandateSize: 4200,
    defaultMinSlice: 80,
    defaultMaxSlice: 1200,
    priceDecimals: 3,
    sizeDecimals: 1,
    fallbackMidUsd: 66.63
  },
  {
    assetId: 1,
    symbol: "BTC",
    name: "Bitcoin",
    codeLabel: "BTC PERP",
    indexLabel: "02 — 04",
    subtitle: "DEEP LIQUIDITY · INSTITUTIONAL",
    description:
      "High notional perpetual execution calibrated against global CEX VWAP from Binance, Bybit, Coinbase, and OKX. Halts toxic fills during localized squeeze premiums.",
    specs: ["CROSS-VENUE", "EIP-712 GUARD", "NON-CUSTODIAL"],
    hyperliquidCoin: "BTC",
    coingeckoId: "bitcoin",
    defaultMandateSize: 6.5,
    defaultMinSlice: 0.12,
    defaultMaxSlice: 1.8,
    priceDecimals: 1,
    sizeDecimals: 3,
    fallbackMidUsd: 47193.0
  },
  {
    assetId: 2,
    symbol: "ETH",
    name: "Ethereum",
    codeLabel: "ETH PERP",
    indexLabel: "03 — 04",
    subtitle: "VAULT REBALANCE · TCA PROOF",
    description:
      "Purpose built for DAO treasuries and delta neutral vaults rebalancing size across HyperCore without leaking parent remaining inventory into public calldata.",
    specs: ["HASH SEALED", "SELF-HEALING", "ASYNC LOCK"],
    hyperliquidCoin: "ETH",
    coingeckoId: "ethereum",
    defaultMandateSize: 165,
    defaultMinSlice: 4,
    defaultMaxSlice: 45,
    priceDecimals: 2,
    sizeDecimals: 2,
    fallbackMidUsd: 1517.79
  },
  {
    assetId: 3,
    symbol: "SOL",
    name: "Solana",
    codeLabel: "SOL PERP",
    indexLabel: "04 — 04",
    subtitle: "HIGH BETA · ANTI-SPOOF",
    description:
      "Volatile perpetual book protected by sub second ArbSys block persistence. Ignores fleeting fake ask walls across the asynchronous CoreWriter settlement gap.",
    specs: ["VOLATILITY CAP", "MIN-DEPTH", "VERIFIED TCA"],
    hyperliquidCoin: "SOL",
    coingeckoId: "solana",
    defaultMandateSize: 2800,
    defaultMinSlice: 60,
    defaultMaxSlice: 750,
    priceDecimals: 2,
    sizeDecimals: 1,
    fallbackMidUsd: 58.98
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
