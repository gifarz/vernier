import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { elysiumMainnet, elysiumTestnet, toE8 } from "../src/lib/chains";
import { fetchCoinGeckoRegime, fetchHyperCoreBook } from "../src/lib/market-data";
import { signCoinGeckoRegimeAttestation } from "../src/lib/regime-signer";

/**
 * Vernier Standalone Asynchronous Multi-Block Keeper
 *
 * Unlike synchronous browser simulations, real ElysiumCoreWriter execution spans multiple
 * 100 ms Orbit blocks. This keeper runs an explicit state-machine loop against a deployed
 * VernierEngine on Elysium Testnet (99801) or Mainnet (99901):
 *   1. Polls ArbSys(0x64).arbBlockNumber() and VernierEngine.mandates(mandateId)
 *   2. Samples live depth into the 3-block ring buffer when blocks advance
 *   3. Signs an EIP-712 CoinGecko RegimeAttestation using server-only REGIME_SIGNER_PRIVATE_KEY
 *   4. Calls executeSlice() when ACTIVE; waits passively while IN_FLIGHT
 *   5. Calls reconcileStuckIntentViaEL1Read() if a callback stalls past callbackTimeoutArbBlocks
 */

const MANDATE_STATUS = ["NONE", "ACTIVE", "IN_FLIGHT", "COMPLETED", "CANCELLED"] as const;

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
        "Optional: COINGECKO_API_KEY, ELYSIUM_TESTNET_RPC_URL, ELYSIUM_MAINNET_RPC_URL, KEEPER_POLL_MS"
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
  let lastSampledArbBlock = 0n;

  console.log(
    `Vernier async keeper online | network=${chain.name} (${chain.id}) | engine=${engineAddress} | mandate=#${mandateId} | keeper=${keeperAccount.address}`
  );

  while (true) {
    try {
      const arbBlockRaw = await publicClient.call({
        to: "0x0000000000000000000000000000000000000064",
        data: "0xa3b1b31d"
      });
      const currentArbBlock = arbBlockRaw.data ? BigInt(arbBlockRaw.data) : 0n;

      const m = (await publicClient.readContract({
        address: engineAddress,
        abi: engineAbi,
        functionName: "mandates",
        args: [mandateId]
      })) as any[];

      const assetId = Number(m[2]);
      const statusIdx = Number(m[4]);
      const status = MANDATE_STATUS[statusIdx] ?? "NONE";
      const callbackTimeoutBlocks = BigInt(m[17] ?? 30);
      const inFlightSinceArbBlock = BigInt(m[28] ?? 0);

      if (status === "NONE" || status === "COMPLETED" || status === "CANCELLED") {
        console.log(`[arb #${currentArbBlock}] Mandate #${mandateId} terminal state: ${status}. Exiting loop.`);
        break;
      }

      if (status === "IN_FLIGHT") {
        const elapsed = currentArbBlock > inFlightSinceArbBlock ? currentArbBlock - inFlightSinceArbBlock : 0n;
        console.log(
          `[arb #${currentArbBlock}] Mandate #${mandateId} IN_FLIGHT (${elapsed}/${callbackTimeoutBlocks} blocks elapsed).`
        );
        if (elapsed >= callbackTimeoutBlocks) {
          console.log(`[arb #${currentArbBlock}] Callback timeout reached — calling reconcileStuckIntentViaEL1Read...`);
          const txHash = await walletClient.writeContract({
            address: engineAddress,
            abi: engineAbi,
            functionName: "reconcileStuckIntentViaEL1Read",
            args: [mandateId]
          });
          console.log(`  -> self-heal tx: ${txHash}`);
        }
        await sleep(pollMs);
        continue;
      }

      // Advance depth persistence ring on fresh Orbit blocks
      if (currentArbBlock > lastSampledArbBlock) {
        const sampleHash = await walletClient.writeContract({
          address: engineAddress,
          abi: engineAbi,
          functionName: "sampleBookDepth",
          args: [mandateId]
        });
        lastSampledArbBlock = currentArbBlock;
        console.log(`[arb #${currentArbBlock}] sampleBookDepth tx: ${sampleHash}`);
      }

      // Fetch live CoinGecko regime and sign strictly server-side using REGIME_SIGNER_PRIVATE_KEY
      const refBook = await fetchHyperCoreBook(assetId, "normal", Boolean(m[3]));
      const regimeFeed = await fetchCoinGeckoRegime(assetId, refBook);
      const signed = await signCoinGeckoRegimeAttestation(
        regimeFeed,
        chain.id,
        verifierAddress,
        regimePk
      );

      const execHash = await walletClient.writeContract({
        address: engineAddress,
        abi: engineAbi,
        functionName: "executeSlice",
        args: [
          mandateId,
          maxSliceCapE8,
          signed.attestation,
          signed.signature,
          BigInt(Date.now())
        ]
      });
      console.log(
        `[arb #${currentArbBlock}] executeSlice tx: ${execHash} (CG source=${regimeFeed.source}, globalVwap=${regimeFeed.globalVwapUsd.toFixed(3)})`
      );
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
