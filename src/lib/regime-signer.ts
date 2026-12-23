import { privateKeyToAccount } from "viem/accounts";
import { toE8 } from "./chains";
import type { CoinGeckoRegimeFeed } from "./market-data";

// Deterministic devnet oracle signer key (override in production via REGIME_SIGNER_PRIVATE_KEY)
export const DEFAULT_REGIME_SIGNER_PK =
  (typeof process !== "undefined" && process.env
    ? (process.env.REGIME_SIGNER_PRIVATE_KEY as `0x${string}` | undefined)
    : undefined) ??
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

export function getRegimeSignerAccount() {
  return privateKeyToAccount(DEFAULT_REGIME_SIGNER_PK);
}

export interface SignedRegimePayload {
  signer: `0x${string}`;
  signature: `0x${string}`;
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
}

export async function signCoinGeckoRegimeAttestation(
  feed: CoinGeckoRegimeFeed,
  chainId: number,
  verifyingContract: `0x${string}`
): Promise<SignedRegimePayload> {
  const account = getRegimeSignerAccount();

  const attestation = {
    assetId: feed.assetId,
    globalVwapE8: toE8(feed.globalVwapUsd),
    globalVolume24hUsdE8: toE8(feed.globalVolume24hUsd),
    realizedVolBps: feed.realizedVolBps,
    crossVenueSpreadBps: feed.crossVenueSpreadBps,
    recommendedSliceFactorBps: feed.recommendedSliceFactorBps,
    attestedAtMs: BigInt(feed.attestedAtMs),
    validUntilMs: BigInt(feed.validUntilMs)
  };

  const signature = await account.signTypedData({
    domain: {
      name: "VernierRegimeOracle",
      version: "1",
      chainId,
      verifyingContract
    },
    types: {
      RegimeAttestation: [
        { name: "assetId", type: "uint32" },
        { name: "globalVwapE8", type: "uint256" },
        { name: "globalVolume24hUsdE8", type: "uint256" },
        { name: "realizedVolBps", type: "uint32" },
        { name: "crossVenueSpreadBps", type: "uint32" },
        { name: "recommendedSliceFactorBps", type: "uint32" },
        { name: "attestedAtMs", type: "uint64" },
        { name: "validUntilMs", type: "uint64" }
      ]
    },
    primaryType: "RegimeAttestation",
    message: attestation
  });

  return {
    signer: account.address,
    signature,
    attestation
  };
}
