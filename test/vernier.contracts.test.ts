import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeAbiParameters, keccak256, parseAbiParameters, toHex, type Abi } from "viem";
import artifactsJson from "../src/generated/contracts.json";
import { ELYSIUM_SYSTEM_ADDRESSES, fromE8, toE8 } from "../src/lib/chains";
import { DEVNET_DEPLOYER, DEVNET_TRADE_AGENT, DEVNET_TRADER, VernierEvmRuntime } from "../src/lib/evm/vernier-vm";
import type { CoinGeckoRegimeFeed, HyperCoreBookFeed } from "../src/lib/market-data";

const artifacts = artifactsJson as Record<string, { abi: Abi; bytecode: `0x${string}` }>;

function makeDeterministicBook(opts?: {
  mid?: number;
  askLevelSize?: number;
  spoofFirstAskSize?: number;
  spreadBps?: number;
  timestampMs?: number;
  hcBlockNumber?: number;
}): HyperCoreBookFeed {
  const mid = opts?.mid ?? 30.0;
  const askSz = opts?.askLevelSize ?? 1200;
  const spreadBps = opts?.spreadBps ?? 6;
  const now = opts?.timestampMs ?? Date.now() - 100;
  const hcBlock = opts?.hcBlockNumber ?? 550_000_001;

  const asks = [0, 1, 2, 3, 4].map((i) => {
    const px = Number((mid * (1 + ((i + 0.5) * spreadBps) / 10_000)).toFixed(4));
    const sz = i === 0 && opts?.spoofFirstAskSize ? opts.spoofFirstAskSize : askSz * (i + 1) * 0.6;
    return {
      price: px,
      size: sz,
      notionalUsd: px * sz,
      priceE8: toE8(px).toString(),
      sizeE8: toE8(sz).toString()
    };
  });

  const bids = [0, 1, 2, 3, 4].map((i) => {
    const px = Number((mid * (1 - ((i + 0.5) * spreadBps) / 10_000)).toFixed(4));
    const sz = askSz * (i + 1) * 0.6;
    return {
      price: px,
      size: sz,
      notionalUsd: px * sz,
      priceE8: toE8(px).toString(),
      sizeE8: toE8(sz).toString()
    };
  });

  return {
    assetId: 0,
    symbol: "HYPE",
    source: "calibrated_mirror",
    midPrice: mid,
    markPrice: mid,
    spreadBps,
    hcBlockNumber: hcBlock,
    hcTimestampMs: now,
    bids,
    asks,
    fullBids: bids,
    fullAsks: asks,
    top5BidDepthSize: bids.reduce((a, b) => a + b.size, 0),
    top5AskDepthSize: asks.reduce((a, b) => a + b.size, 0),
    top5BidDepthUsd: bids.reduce((a, b) => a + b.notionalUsd, 0),
    top5AskDepthUsd: asks.reduce((a, b) => a + b.notionalUsd, 0),
    activeScenario: "normal"
  };
}

function makeRegime(globalVwapUsd = 30.0, factorBps = 10_000): CoinGeckoRegimeFeed {
  const now = Date.now();
  return {
    assetId: 0,
    coingeckoId: "hyperliquid",
    source: "calibrated_mirror",
    volatilityMethod: "mirror_fallback",
    globalVwapUsd,
    globalVolume24hUsd: 650_000_000,
    realizedVolBps: 320,
    crossVenueSpreadBps: 3,
    recommendedSliceFactorBps: factorBps,
    dislocationVsHyperCoreBps: 0,
    attestedAtMs: now,
    validUntilMs: now + 60_000,
    venueTickers: []
  };
}

function buildCommitment(totalSize: number, label = "test") {
  const salt = keccak256(toHex(`salt-${label}`));
  const scheduleSeed = keccak256(toHex(`seed-${label}`));
  const totalSizeE8 = toE8(totalSize);
  const commitment = keccak256(
    encodeAbiParameters(parseAbiParameters("uint256, bytes32, bytes32"), [
      totalSizeE8,
      salt,
      scheduleSeed
    ])
  );
  return { totalSizeE8, salt, scheduleSeed, commitment };
}

describe("VernierEngine + VernierRegimeVerifier Solidity Adversarial Suite", () => {
  it("1. Rejects unauthorized HyperCore trade agents and binds authorized non-custodial agents", async () => {
    const rt = await VernierEvmRuntime.create();
    const unauthorizedAgent = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";

    await assert.rejects(
      () => rt.bindTradeAgent(DEVNET_TRADER, unauthorizedAgent, false),
      /InvalidAgentAuthorization/
    );

    const out = await rt.bindTradeAgent(DEVNET_TRADER, DEVNET_TRADE_AGENT, false);
    assert.ok(out.logs.some((l) => l.eventName === "TradeAgentBound"));
  });

  it("2. Rejects stale EL1Read arrival snapshots when creating a mandate", async () => {
    const rt = await VernierEvmRuntime.create();
    const staleBook = makeDeterministicBook({ timestampMs: Date.now() - 12_000 });
    await rt.syncOrderBookToEL1Read(staleBook);

    const { commitment } = buildCommitment(4000, "stale");
    await assert.rejects(
      () =>
        rt.createMandate({
          assetId: 0,
          isBuy: true,
          sizeCommitment: commitment,
          maxSlippageBps: 50,
          maxDepthParticipationBps: 2000,
          maxSpreadBps: 25,
          maxCrossVenueDislocationBps: 30,
          minSliceSizeE8: toE8(100),
          maxSliceSizeE8: toE8(1500),
          maxCumulativeSizeE8: toE8(5000),
          maxSequencerLagMs: 3000n
        }),
      /StaleArrivalSnapshot/
    );
  });

  it("3. Defeats 1-block $1.5M HyperCore spoof walls using 3-block ArbSys depth persistence ring", async () => {
    const rt = await VernierEvmRuntime.create();
    const normalBook = makeDeterministicBook({ mid: 30.0, askLevelSize: 800, hcBlockNumber: 100 });
    await rt.syncOrderBookToEL1Read(normalBook);

    const { commitment } = buildCommitment(5000, "spoof");
    const { mandateId } = await rt.createMandate({
      assetId: 0,
      isBuy: true,
      sizeCommitment: commitment,
      maxSlippageBps: 60,
      maxDepthParticipationBps: 2000, // 20% of persisted visible depth
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 30,
      minSliceSizeE8: toE8(50),
      maxSliceSizeE8: toE8(50_000), // Intentionally huge maxSlice so only persisted depth ring caps it!
      maxCumulativeSizeE8: toE8(50_000)
    });

    // Block +1: sample normal book again
    const normalBook2 = makeDeterministicBook({ mid: 30.0, askLevelSize: 800, hcBlockNumber: 101 });
    await rt.syncOrderBookToEL1Read(normalBook2);
    await rt.sampleBookDepth(mandateId, 101);

    // Block +2: Attacker flashes a 100,000 HYPE ($3M) fake ask wall on level 0!
    const spoofedBook = makeDeterministicBook({
      mid: 30.0,
      askLevelSize: 800,
      spoofFirstAskSize: 100_000,
      hcBlockNumber: 102
    });
    await rt.syncOrderBookToEL1Read(spoofedBook);

    const execRes = await rt.executeSliceWithRegime({
      mandateId,
      keeperRequestedCapE8: toE8(50_000),
      regimeFeed: makeRegime(30.0),
      book: spoofedBook,
      settleCallbackImmediately: true
    });

    assert.equal(execRes.pausedReason, null);
    const emitted = execRes.sliceOut.logs.find((l) => l.eventName === "SliceIntentEmitted")!;
    const liveDepth = fromE8(emitted.args.liveDepthE8);
    const persistedDepth = fromE8(emitted.args.persistedDepthE8);
    const childSize = fromE8(emitted.args.childSizeE8);

    // Live depth spiked above 100,000 HYPE, while persisted 3-block min remained ~7,200 HYPE!
    assert.ok(liveDepth > 100_000, `Expected spoofed live depth > 100k, got ${liveDepth}`);
    assert.ok(persistedDepth < 10_000, `Expected persisted depth < 10k, got ${persistedDepth}`);
    assert.ok(
      Math.abs(childSize - persistedDepth * 0.2) < 1,
      `Expected childSize (~${persistedDepth * 0.2}) to clamp strictly to 20% of persisted depth, got ${childSize}`
    );
  });

  it("4. Trips CoinGecko EIP-712 cross-venue dislocation circuit breaker and rejects tampered signatures", async () => {
    const rt = await VernierEvmRuntime.create();
    const arrivalBook = makeDeterministicBook({ mid: 30.0, hcBlockNumber: 200 });
    await rt.syncOrderBookToEL1Read(arrivalBook);

    const { commitment } = buildCommitment(3000, "cg-guard");
    const { mandateId } = await rt.createMandate({
      assetId: 0,
      isBuy: true,
      sizeCommitment: commitment,
      maxSlippageBps: 80,
      maxDepthParticipationBps: 2500,
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 25, // Max 25 bps premium over global CEX VWAP
      minSliceSizeE8: toE8(50),
      maxSliceSizeE8: toE8(1200),
      maxCumulativeSizeE8: toE8(4000)
    });

    // Local HyperCore book squeezes +55 bps to $30.165 while CoinGecko global CEX VWAP stays at $30.00
    const squeezedBook = makeDeterministicBook({ mid: 30.165, hcBlockNumber: 201 });
    await rt.syncOrderBookToEL1Read(squeezedBook);

    const pauseRes = await rt.executeSliceWithRegime({
      mandateId,
      keeperRequestedCapE8: toE8(1000),
      regimeFeed: makeRegime(30.0),
      book: squeezedBook
    });

    assert.equal(pauseRes.pausedReason, "COINGECKO_DISLOCATION");

    // Verify forged signature reverts inside VernierRegimeVerifier
    const forgedSig =
      ("0x" + "11".repeat(32) + "22".repeat(32) + "1b") as `0x${string}`;
    await assert.rejects(
      () =>
        rt.executeSliceWithRegime({
          mandateId,
          keeperRequestedCapE8: toE8(1000),
          regimeFeed: makeRegime(30.165),
          book: squeezedBook,
          customSignatureOverride: forgedSig
        }),
      /EVM Revert/
    );
  });

  it("5. Enforces IN_FLIGHT double-fill lock, ignores duplicate callbacks idempotently, and self-heals via EL1Read", async () => {
    const rt = await VernierEvmRuntime.create();
    const book = makeDeterministicBook({ mid: 30.0, hcBlockNumber: 300 });
    await rt.syncOrderBookToEL1Read(book);

    const { commitment } = buildCommitment(3000, "async-safety");
    const { mandateId } = await rt.createMandate({
      assetId: 0,
      isBuy: true,
      sizeCommitment: commitment,
      maxSlippageBps: 60,
      maxDepthParticipationBps: 2500,
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 30,
      minSliceSizeE8: toE8(50),
      maxSliceSizeE8: toE8(800),
      maxCumulativeSizeE8: toE8(4000),
      callbackTimeoutArbBlocks: 10n
    });

    // Emit slice 1 WITHOUT settling callback -> leaves mandate IN_FLIGHT
    const slice1 = await rt.executeSliceWithRegime({
      mandateId,
      keeperRequestedCapE8: toE8(800),
      regimeFeed: makeRegime(30.0),
      book,
      settleCallbackImmediately: false
    });

    // Attempting a concurrent slice while IN_FLIGHT MUST revert
    await assert.rejects(
      () =>
        rt.executeSliceWithRegime({
          mandateId,
          keeperRequestedCapE8: toE8(800),
          regimeFeed: makeRegime(30.0),
          book
        }),
      /IntentAlreadyInFlight/
    );

    // Self-heal via EL1Read position delta after timeout blocks elapse
    const healOut = await rt.selfHealStuckIntent(mandateId, true);
    assert.ok(healOut.logs.some((l) => l.eventName === "IntentSelfHealedViaEL1Read"));

    const viewAfterHeal = await rt.getMandateView(mandateId);
    assert.equal(viewAfterHeal?.status, "ACTIVE");
    assert.equal(viewAfterHeal?.executedSize, 800);

    // Late duplicate keeper callback arriving AFTER self-heal must be ignored idempotently without double-counting!
    const dupOut = await rt.triggerDuplicateCallback(
      slice1.intentId,
      toE8(800),
      toE8(30.0),
      305n
    );
    assert.ok(dupOut.logs.some((l) => l.eventName === "DuplicateCallbackIgnored"));

    const viewAfterDup = await rt.getMandateView(mandateId);
    assert.equal(viewAfterDup?.executedSize, 800);
  });

  it("6. Completes full multi-slice iceberg execution, verifies keccak256 reveal, and proves positive TCA savings", async () => {
    const rt = await VernierEvmRuntime.create();
    const book = makeDeterministicBook({ mid: 30.0, askLevelSize: 700, hcBlockNumber: 400 });
    await rt.syncOrderBookToEL1Read(book);

    const targetSize = 2400;
    const { totalSizeE8, salt, scheduleSeed, commitment } = buildCommitment(targetSize, "full-tca");
    const { mandateId } = await rt.createMandate({
      assetId: 0,
      isBuy: true,
      sizeCommitment: commitment,
      maxSlippageBps: 50,
      maxDepthParticipationBps: 2000,
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 30,
      minSliceSizeE8: toE8(50),
      maxSliceSizeE8: toE8(800),
      maxCumulativeSizeE8: toE8(3000)
    });

    // Execute 3 depth-calibrated slices of 800 HYPE each -> 2,400 HYPE total
    for (let i = 1; i <= 3; i++) {
      const nextBook = makeDeterministicBook({
        mid: 30.0,
        askLevelSize: 700,
        hcBlockNumber: 400 + i * 2
      });
      await rt.syncOrderBookToEL1Read(nextBook);
      await rt.executeSliceWithRegime({
        mandateId,
        keeperRequestedCapE8: toE8(800),
        regimeFeed: makeRegime(30.0),
        book: nextBook,
        settleCallbackImmediately: true
      });
    }

    // Wrong salt reveal MUST revert
    const badSalt = keccak256(toHex("wrong-salt"));
    await assert.rejects(
      () =>
        rt.revealAndCompleteMandate({
          mandateId,
          totalSizeE8,
          salt: badSalt,
          scheduleSeed
        }),
      /CommitmentMismatch/
    );

    // Valid reveal succeeds and mints immutable on-chain TCA report
    const revealOut = await rt.revealAndCompleteMandate({
      mandateId,
      totalSizeE8,
      salt,
      scheduleSeed
    });
    assert.ok(revealOut.logs.some((l) => l.eventName === "MandateRevealedAndCompleted"));

    const finalView = await rt.getMandateView(mandateId);
    assert.equal(finalView?.status, "COMPLETED");
    assert.equal(finalView?.revealedTotalSize, targetSize);
    assert.ok(
      (finalView?.tca.slippageSavedVsSweepBps ?? 0) > 0,
      `Expected positive slippage savings vs single market sweep, got ${finalView?.tca.slippageSavedVsSweepBps} bps`
    );
  });

  it("7. Enforces CoreWriterExecutionAdapter caller authorization and one-time setEngine immutability", async () => {
    const rt = await VernierEvmRuntime.create();
    const attacker = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65" as const;
    const dummyIntent = {
      trader: DEVNET_TRADER,
      tradeAgent: DEVNET_TRADE_AGENT,
      assetId: 0,
      isBuy: true,
      sizeE8: toE8(100),
      limitPriceE8: toE8(30),
      tif: 0,
      reduceOnly: false,
      clientNonce: 99n
    };

    // Unauthorized caller cannot submit or cancel intents via the adapter
    await assert.rejects(
      () =>
        rt.callContract({
          caller: attacker,
          to: rt.executionAdapterAddress,
          abi: artifacts.CoreWriterExecutionAdapter.abi,
          functionName: "submitOrderIntent",
          args: [dummyIntent]
        }),
      /UnauthorizedEngine/
    );

    const dummyIntentId = keccak256(toHex("dummy-intent"));
    await assert.rejects(
      () =>
        rt.callContract({
          caller: attacker,
          to: rt.executionAdapterAddress,
          abi: artifacts.CoreWriterExecutionAdapter.abi,
          functionName: "cancelOrderIntent",
          args: [dummyIntentId, DEVNET_TRADER, 0]
        }),
      /UnauthorizedEngine/
    );

    // Owner cannot re-wire engine once setEngine has been called
    await assert.rejects(
      () =>
        rt.callContract({
          caller: DEVNET_DEPLOYER,
          to: rt.executionAdapterAddress,
          abi: artifacts.CoreWriterExecutionAdapter.abi,
          functionName: "setEngine",
          args: [attacker]
        }),
      /EngineAlreadyWired/
    );
  });

  it("8. Enforces contract-level maxCumulativeSizeE8 hard cap to prevent keeper overshoot", async () => {
    const rt = await VernierEvmRuntime.create();
    const book = makeDeterministicBook({ mid: 30.0, askLevelSize: 2000, hcBlockNumber: 600 });
    await rt.syncOrderBookToEL1Read(book);

    const { commitment } = buildCommitment(1000, "hard-cap");
    const { mandateId } = await rt.createMandate({
      assetId: 0,
      isBuy: true,
      sizeCommitment: commitment,
      maxSlippageBps: 60,
      maxDepthParticipationBps: 5000,
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 30,
      minSliceSizeE8: toE8(300),
      maxSliceSizeE8: toE8(800),
      maxCumulativeSizeE8: toE8(1000)
    });

    // Slice 1: fills 800 HYPE
    await rt.executeSliceWithRegime({
      mandateId,
      keeperRequestedCapE8: toE8(800),
      regimeFeed: makeRegime(30.0),
      book,
      settleCallbackImmediately: true
    });

    // Slice 2: buggy keeper requests 50,000 HYPE -> Solidity clamps strictly to remaining 200 HYPE hard cap
    const book2 = makeDeterministicBook({ mid: 30.0, askLevelSize: 2000, hcBlockNumber: 602 });
    await rt.syncOrderBookToEL1Read(book2);
    await rt.executeSliceWithRegime({
      mandateId,
      keeperRequestedCapE8: toE8(50_000),
      regimeFeed: makeRegime(30.0),
      book: book2,
      settleCallbackImmediately: true
    });

    const view = await rt.getMandateView(mandateId);
    assert.equal(view?.executedSize, 1000);
    assert.equal(view?.maxCumulativeSize, 1000);

    // Slice 3: any further slice MUST revert with CumulativeCapReached
    const book3 = makeDeterministicBook({ mid: 30.0, askLevelSize: 2000, hcBlockNumber: 604 });
    await rt.syncOrderBookToEL1Read(book3);
    await assert.rejects(
      () =>
        rt.executeSliceWithRegime({
          mandateId,
          keeperRequestedCapE8: toE8(500),
          regimeFeed: makeRegime(30.0),
          book: book3
        }),
      /CumulativeCapReached/
    );

    // Also verify revealing a size above maxCumulativeSizeE8 reverts with RevealedSizeExceedsCap
    const over = buildCommitment(1500, "over-cap");
    const { mandateId: overMandateId } = await rt.createMandate({
      assetId: 0,
      isBuy: true,
      sizeCommitment: over.commitment,
      maxSlippageBps: 60,
      maxDepthParticipationBps: 5000,
      maxSpreadBps: 25,
      maxCrossVenueDislocationBps: 30,
      minSliceSizeE8: toE8(100),
      maxSliceSizeE8: toE8(800),
      maxCumulativeSizeE8: toE8(1000)
    });

    await assert.rejects(
      () =>
        rt.revealAndCompleteMandate({
          mandateId: overMandateId,
          totalSizeE8: over.totalSizeE8,
          salt: over.salt,
          scheduleSeed: over.scheduleSeed
        }),
      /RevealedSizeExceedsCap/
    );
  });

  it("9. Completes full 5-transaction adapter deployment wiring dry-run and verifies getters", async () => {
    const rt = await VernierEvmRuntime.create();

    const engineReadEl1 = await rt.callContract<`0x${string}`>({
      caller: DEVNET_TRADER,
      to: rt.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "el1Read",
      isStatic: true
    });
    const engineReadCw = await rt.callContract<`0x${string}`>({
      caller: DEVNET_TRADER,
      to: rt.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "coreWriter",
      isStatic: true
    });
    const wiredEngine = await rt.callContract<`0x${string}`>({
      caller: DEVNET_TRADER,
      to: rt.executionAdapterAddress,
      abi: artifacts.CoreWriterExecutionAdapter.abi,
      functionName: "engine",
      isStatic: true
    });
    const bookKind = await rt.callContract<string>({
      caller: DEVNET_TRADER,
      to: rt.bookAdapterAddress,
      abi: artifacts.EL1ReadBookAdapter.abi,
      functionName: "adapterKind",
      isStatic: true
    });
    const execKind = await rt.callContract<string>({
      caller: DEVNET_TRADER,
      to: rt.executionAdapterAddress,
      abi: artifacts.CoreWriterExecutionAdapter.abi,
      functionName: "adapterKind",
      isStatic: true
    });
    const targetRead = await rt.callContract<`0x${string}`>({
      caller: DEVNET_TRADER,
      to: rt.bookAdapterAddress,
      abi: artifacts.EL1ReadBookAdapter.abi,
      functionName: "target",
      isStatic: true
    });

    assert.equal(engineReadEl1.returnValue.toLowerCase(), rt.bookAdapterAddress.toLowerCase());
    assert.equal(engineReadCw.returnValue.toLowerCase(), rt.executionAdapterAddress.toLowerCase());
    assert.equal(wiredEngine.returnValue.toLowerCase(), rt.engineAddress.toLowerCase());
    assert.equal(targetRead.returnValue.toLowerCase(), ELYSIUM_SYSTEM_ADDRESSES.el1Read.toLowerCase());
    assert.equal(bookKind.returnValue, "EL1ReadBookAdapter-v1");
    assert.equal(execKind.returnValue, "CoreWriterExecutionAdapter-v2");
  });
});
