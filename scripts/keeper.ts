import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { elysiumMainnet, elysiumTestnet, toE8 } from "../src/lib/chains";
import { parseMandateTuple, runKeeperTick, type KeeperDeps } from "../src/lib/keeper-core";
import { fetchCoinGeckoRegime, fetchHyperCoreBook } from "../src/lib/market-data";
import { signCoinGeckoRegimeAttestation } from "../src/lib/regime-signer";

/**
 * Vernier Standalone Asynchronous Multi-Block Keeper
 *
 * Delegates all state-machine transitions to `src/lib/keeper-core.ts`:
 *   - Respects contract-enforced `maxCumulativeSizeE8` hard cap AND optional private `KEEPER_TARGET_TOTAL_SIZE`
 *   - Polls ArbSys(0x64).arbBlockNumber() and samples the 3-block depth ring on advancing blocks
 *   - Signs EIP-712 CoinGecko attestations server-side via REGIME_SIGNER_PRIVATE_KEY
 *   - Waits passively while IN_FLIGHT and self-heals via EL1Read position delta after timeout
 *   - Auto-reveals commitment and stops cleanly once target is reached (when salt/seed are supplied)
 */

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const networkArg = process.argv[2] || "testnet";
  const mandateId = BigInt(process.argv[3] || "1");
  const chain = networkArg === "mainnet" ? elysiumMainnet : elysiumTestnet;
  const rpcUrl =
    networkArg === "mainnet"
      ? process.env.ELYSIUM_MAINNET_RPC_URL || "https://rpc.elysium.kinetiq.xyz"
      : process.env.ELYSIUM_TESTNET_RPC_URL || "https://testnet-rpc.elysium.kinetiq.xyz";

  const keeperPk = process.env.KEEPER_PRIVATE_KEY as `0x${string}` | undefined;
  const regimePk = process.env.REGIME_SIGNER_PRIVATE_KEY as `0x${string}` | undefined;
  const engineAddress = process.env.VERNIER_ENGINE_ADDRESS as `0x${string}` | undefined;
  const verifierAddress = process.env.VERNIER_VERIFIER_ADDRESS as `0x${string}` | undefined;

  if (!keeperPk || !regimePk || !engineAddress || !verifierAddress) {
    console.error(
      [
        "Missing required server environment variables for live Elysium keeper.",
        "Required: KEEPER_PRIVATE_KEY, REGIME_SIGNER_PRIVATE_KEY, VERNIER_ENGINE_ADDRESS, VERNIER_VERIFIER_ADDRESS",
        "Optional: KEEPER_TARGET_TOTAL_SIZE, KEEPER_SALT, KEEPER_SCHEDULE_SEED, KEEPER_MAX_SLICE_SIZE, COINGECKO_API_KEY, KEEPER_POLL_MS"
      ].join("\n")
    );
    process.exit(1);
  }

  const artifactsPath = path.join(process.cwd(), "src", "generated", "contracts.json");
  const artifacts = JSON.parse(fs.readFileSync(artifactsPath, "utf8"));
  const engineAbi = artifacts.VernierEngine.abi as Abi;

  const keeperAccount = privateKeyToAccount(keeperPk);
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account: keeperAccount, chain, transport: http(rpcUrl) });

  const pollMs = Math.max(250, Number(process.env.KEEPER_POLL_MS || "1200"));
  const maxSliceCapE8 = toE8(Number(process.env.KEEPER_MAX_SLICE_SIZE || "0"));
  const targetTotalSizeE8 = toE8(Number(process.env.KEEPER_TARGET_TOTAL_SIZE || "0"));
  const salt = process.env.KEEPER_SALT as `0x${string}` | undefined;
  const scheduleSeed = process.env.KEEPER_SCHEDULE_SEED as `0x${string}` | undefined;

  let lastSampledArbBlock = 0n;

  const deps: KeeperDeps = {
    getArbBlockNumber: async () => {
      const arbBlockRaw = await publicClient.call({
        to: "0x0000000000000000000000000000000000000064",
        data: "0xa3b1b31d"
      });
      return arbBlockRaw.data ? BigInt(arbBlockRaw.data) : 0n;
    },
    getMandate: async (id) => {
      const raw = (await publicClient.readContract({
        address: engineAddress,
        abi: engineAbi,
        functionName: "mandates",
        args: [id]
      })) as any[];
      return parseMandateTuple(raw);
    },
    sampleBookDepth: async (id) => {
      return walletClient.writeContract({
        address: engineAddress,
        abi: engineAbi,
        functionName: "sampleBookDepth",
        args: [id]
      });
    },
    getSignedRegime: async (assetId, isBuy) => {
      const refBook = await fetchHyperCoreBook(assetId, "normal", isBuy);
      const regimeFeed = await fetchCoinGeckoRegime(assetId, refBook);
      const signed = await signCoinGeckoRegimeAttestation(
        regimeFeed,
        chain.id,
        verifierAddress,
        regimePk
      );
      return {
        attestation: signed.attestation,
        signature: signed.signature,
        source: regimeFeed.source,
        globalVwapUsd: regimeFeed.globalVwapUsd
      };
    },
    executeSlice: async (id, sliceCapE8, signed, wallClockMs) => {
      return walletClient.writeContract({
        address: engineAddress,
        abi: engineAbi,
        functionName: "executeSlice",
        args: [id, sliceCapE8, signed.attestation, signed.signature, wallClockMs]
      });
    },
    reconcileStuckIntent: async (id) => {
      return walletClient.writeContract({
        address: engineAddress,
        abi: engineAbi,
        functionName: "reconcileStuckIntentViaEL1Read",
        args: [id]
      });
    },
    revealAndComplete: async (id, totalSizeE8, revealSalt, revealSeed) => {
      return walletClient.writeContract({
        address: engineAddress,
        abi: engineAbi,
        functionName: "revealAndCompleteMandate",
        args: [id, totalSizeE8, revealSalt, revealSeed]
      });
    }
  };

  console.log(
    `Vernier async keeper online | network=${chain.name} (${chain.id}) | engine=${engineAddress} | mandate=#${mandateId} | keeper=${keeperAccount.address} | targetE8=${targetTotalSizeE8}`
  );

  while (true) {
    try {
      const result = await runKeeperTick(deps, {
        mandateId,
        maxSliceCapE8,
        targetTotalSizeE8,
        salt,
        scheduleSeed,
        lastSampledArbBlock
      });

      if (result.action === "STOP_TERMINAL") {
        console.log(`[arb #${result.arbBlock}] Terminal state ${result.status}. Exiting.`);
        break;
      }
      if (result.action === "REVEALED_COMPLETE") {
        console.log(`[arb #${result.arbBlock}] Target reached and revealed tx: ${result.txHash}. Exiting.`);
        break;
      }
      if (result.action === "STOP_TARGET_REACHED") {
        console.log(`[arb #${result.arbBlock}] Target/cap reached (executedE8=${result.executedSizeE8}). Exiting.`);
        break;
      }
      if (result.action === "SELF_HEALED") {
        console.log(`[arb #${result.arbBlock}] Self-healed stuck IN_FLIGHT intent tx: ${result.txHash}`);
      } else if (result.action === "WAIT_IN_FLIGHT") {
        console.log(`[arb #${result.arbBlock}] IN_FLIGHT (${result.elapsed}/${result.timeout} blocks). Waiting.`);
      } else if (result.action === "EXECUTED_SLICE") {
        lastSampledArbBlock = result.sampledArbBlock;
        console.log(
          `[arb #${result.arbBlock}] executeSlice tx: ${result.txHash} (capE8=${result.sliceCapE8}, CG=${result.regimeSource}, vwap=${result.globalVwapUsd.toFixed(3)})`
        );
      }
    } catch (err: any) {
      console.error(`Keeper cycle error: ${err?.shortMessage ?? err?.message ?? err}`);
    }

    await sleep(pollMs);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
