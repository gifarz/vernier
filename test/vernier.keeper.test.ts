import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keccak256, toHex } from "viem";
import { toE8 } from "../src/lib/chains";
import {
  runKeeperTick,
  type KeeperDeps,
  type KeeperMandateSnapshot,
  type KeeperSignedRegime
} from "../src/lib/keeper-core";

function mockRegime(): KeeperSignedRegime {
  return {
    attestation: {
      assetId: 0,
      globalVwapE8: toE8(66.5),
      globalVolume24hUsdE8: toE8(500_000_000),
      realizedVolBps: 310,
      crossVenueSpreadBps: 3,
      recommendedSliceFactorBps: 9000,
      attestedAtMs: 1_000_000n,
      validUntilMs: 1_060_000n
    },
    signature: ("0x" + "aa".repeat(65)) as `0x${string}`,
    source: "coingecko_live",
    globalVwapUsd: 66.5
  };
}

function makeDeps(
  arbBlock: bigint,
  mandate: KeeperMandateSnapshot,
  calls: string[]
): KeeperDeps {
  return {
    getArbBlockNumber: async () => arbBlock,
    getMandate: async () => mandate,
    sampleBookDepth: async () => {
      calls.push("sampleBookDepth");
      return "0xsample";
    },
    getSignedRegime: async () => {
      calls.push("getSignedRegime");
      return mockRegime();
    },
    executeSlice: async (_id, sliceCapE8) => {
      calls.push(`executeSlice:${sliceCapE8.toString()}`);
      return "0xexec";
    },
    reconcileStuckIntent: async () => {
      calls.push("reconcileStuckIntent");
      return "0xheal";
    },
    revealAndComplete: async (_id, totalSizeE8) => {
      calls.push(`revealAndComplete:${totalSizeE8.toString()}`);
      return "0xreveal";
    }
  };
}

describe("Vernier Async Keeper State Machine Unit Suite", () => {
  it("1. ACTIVE mandate samples depth and clamps sliceCap to remaining private target", async () => {
    const calls: string[] = [];
    const res = await runKeeperTick(
      makeDeps(
        105n,
        {
          assetId: 0,
          isBuy: true,
          status: "ACTIVE",
          executedSizeE8: toE8(850),
          maxCumulativeSizeE8: toE8(1250),
          callbackTimeoutArbBlocks: 15n,
          inFlightSinceArbBlock: 0n
        },
        calls
      ),
      {
        mandateId: 1n,
        maxSliceCapE8: toE8(500),
        targetTotalSizeE8: toE8(1000),
        lastSampledArbBlock: 100n
      }
    );

    assert.equal(res.action, "EXECUTED_SLICE");
    assert.equal(res.sliceCapE8, toE8(150)); // 1000 target - 850 executed = 150 (clamped below 500 maxSliceCap)
    assert.deepEqual(calls, [
      "sampleBookDepth",
      "getSignedRegime",
      `executeSlice:${toE8(150).toString()}`
    ]);
  });

  it("2. IN_FLIGHT mandate before timeout waits passively without sending overlapping slices", async () => {
    const calls: string[] = [];
    const res = await runKeeperTick(
      makeDeps(
        112n,
        {
          assetId: 0,
          isBuy: true,
          status: "IN_FLIGHT",
          executedSizeE8: toE8(400),
          maxCumulativeSizeE8: toE8(1250),
          callbackTimeoutArbBlocks: 15n,
          inFlightSinceArbBlock: 105n
        },
        calls
      ),
      {
        mandateId: 1n,
        maxSliceCapE8: toE8(500),
        targetTotalSizeE8: toE8(1000),
        lastSampledArbBlock: 105n
      }
    );

    assert.equal(res.action, "WAIT_IN_FLIGHT");
    assert.equal(res.elapsed, 7n);
    assert.equal(calls.length, 0);
  });

  it("3. IN_FLIGHT mandate at timeout invokes reconcileStuckIntent self-heal", async () => {
    const calls: string[] = [];
    const res = await runKeeperTick(
      makeDeps(
        125n,
        {
          assetId: 0,
          isBuy: true,
          status: "IN_FLIGHT",
          executedSizeE8: toE8(400),
          maxCumulativeSizeE8: toE8(1250),
          callbackTimeoutArbBlocks: 15n,
          inFlightSinceArbBlock: 105n
        },
        calls
      ),
      {
        mandateId: 1n,
        maxSliceCapE8: toE8(500),
        targetTotalSizeE8: toE8(1000),
        lastSampledArbBlock: 105n
      }
    );

    assert.equal(res.action, "SELF_HEALED");
    assert.deepEqual(calls, ["reconcileStuckIntent"]);
  });

  it("4. Stops slicing when target reached and auto-reveals if salt/seed are supplied", async () => {
    const callsReveal: string[] = [];
    const salt = keccak256(toHex("keeper-salt"));
    const seed = keccak256(toHex("keeper-seed"));

    const revealRes = await runKeeperTick(
      makeDeps(
        130n,
        {
          assetId: 0,
          isBuy: true,
          status: "ACTIVE",
          executedSizeE8: toE8(1000),
          maxCumulativeSizeE8: toE8(1250),
          callbackTimeoutArbBlocks: 15n,
          inFlightSinceArbBlock: 0n
        },
        callsReveal
      ),
      {
        mandateId: 1n,
        maxSliceCapE8: toE8(500),
        targetTotalSizeE8: toE8(1000),
        salt,
        scheduleSeed: seed,
        lastSampledArbBlock: 129n
      }
    );

    assert.equal(revealRes.action, "REVEALED_COMPLETE");
    assert.deepEqual(callsReveal, [`revealAndComplete:${toE8(1000).toString()}`]);

    const callsStop: string[] = [];
    const stopRes = await runKeeperTick(
      makeDeps(
        131n,
        {
          assetId: 0,
          isBuy: true,
          status: "ACTIVE",
          executedSizeE8: toE8(1250),
          maxCumulativeSizeE8: toE8(1250),
          callbackTimeoutArbBlocks: 15n,
          inFlightSinceArbBlock: 0n
        },
        callsStop
      ),
      {
        mandateId: 1n,
        maxSliceCapE8: toE8(500),
        targetTotalSizeE8: 0n,
        lastSampledArbBlock: 130n
      }
    );

    assert.equal(stopRes.action, "STOP_TARGET_REACHED");
    assert.equal(callsStop.length, 0);
  });
});
