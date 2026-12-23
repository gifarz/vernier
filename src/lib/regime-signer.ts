import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { toE8 } from "./chains";
import type { CoinGeckoRegimeFeed } from "./market-data";

// Ephemeral in-memory key strictly for local browser EVM sandbox sessions (never reused in production!).
// Server/keeper/edge deployments MUST supply REGIME_SIGNER_PRIVATE_KEY via environment secret.
let ephemeralSandboxPk: `0x${string}` | null = null;

function resolveSignerPrivateKey(explicitPk?: `0x${string}`): `0x${string}` {
  if (explicitPk) return explicitPk;
  const envPk =
    typeof process !== "undefined" && process.env
      ? (process.env.REGIME_SIGNER_PRIVATE_KEY as `0x${string}` | undefined)
      : undefined;
  if (envPk && /^0x[0-9a-fA-F]{64}$/.test(envPk)) {
    return envPk;
  }
  if (!ephemeralSandboxPk) {
    ephemeralSandboxPk = generatePrivateKey();
  }
  return ephemeralSandboxPk;
}

export function getRegimeSignerAccount(explicitPk?: `0x${string}`) {
  return privateKeyToAccount(resolveSignerPrivateKey(explicitPk));
}

export function isServerSignerConfigured(): boolean {
  const envPk =
    typeof process !== "undefined" && process.env
      ? process.env.REGIME_SIGNER_PRIVATE_KEY
      : undefined;
  return Boolean(envPk && /^0x[0-9a-fA-F]{64}$/.test(envPk));
}

export interface SignedRegimePayload {
  signer: `0x${string}`;
  signature: `0x${string}`;
  signerMode: "server_env" | "ephemeral_sandbox";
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
  verifyingContract: `0x${string}`,
  explicitServerPk?: `0x${string}`
): Promise<SignedRegimePayload> {
  const pk = resolveSignerPrivateKey(explicitServerPk);
  const account = privateKeyToAccount(pk);
  const signerMode =
    explicitServerPk || isServerSignerConfigured() ? "server_env" : "ephemeral_sandbox";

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
    signerMode,
    attestation
  };
}
