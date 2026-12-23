import { createCustomCommon, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM, type EVM, type Log } from "@ethereumjs/evm";
import { Account, bytesToHex, createAddressFromString, hexToBytes } from "@ethereumjs/util";
import {
  decodeErrorResult,
  decodeFunctionResult,
  encodeDeployData,
  encodeFunctionData,
  keccak256,
  parseEventLogs,
  toHex,
  type Abi
} from "viem";
import artifactsJson from "@/generated/contracts.json";
import { ELYSIUM_SYSTEM_ADDRESSES, fromE8, getAssetById, toE8 } from "../chains";
import type { AnomalyScenario, CoinGeckoRegimeFeed, HyperCoreBookFeed } from "../market-data";
import { getRegimeSignerAccount, signCoinGeckoRegimeAttestation } from "../regime-signer";
import type { DevnetMandateView, DevnetStateResponse, EvmTxLogEntry } from "./types";

const artifacts = artifactsJson as Record<
  string,
  {
    contractName: string;
    abi: Abi;
    bytecode: `0x${string}`;
    deployedBytecode: `0x${string}`;
  }
>;

export const DEVNET_CHAIN_ID = 99801;
export const DEVNET_DEPLOYER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as const;
export const DEVNET_TRADER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;
export const DEVNET_TRADE_AGENT = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as const;
export const DEVNET_KEEPER = "0x90F79bf6EB2c4f870365E785982E1f101E93b906" as const;

const STATUS_NAMES = ["NONE", "ACTIVE", "IN_FLIGHT", "COMPLETED", "CANCELLED"] as const;
const PAUSE_REASONS = [
  "NONE",
  "STALE_EL1_DATA",
  "STALE_COINGECKO_REGIME",
  "COINGECKO_DISLOCATION",
  "SPREAD_TOO_WIDE",
  "THIN_BOOK_DEPTH",
  "EXPIRED_MANDATE"
] as const;

export interface DecodedCallOutput<T = any> {
  returnValue: T;
  gasUsed: number;
  txHash: `0x${string}`;
  logs: Array<{ eventName: string; args: Record<string, any>; address: `0x${string}` }>;
}

export class VernierEvmRuntime {
  private evm!: EVM;
  public bookAdapterAddress!: `0x${string}`;
  public executionAdapterAddress!: `0x${string}`;
  public verifierAddress!: `0x${string}`;
  public engineAddress!: `0x${string}`;
  public regimeSignerAddress!: `0x${string}`;
  public activeMandateId: number | null = null;
  public txLedger: EvmTxLogEntry[] = [];
  private txSequence = 0;

  static async create(): Promise<VernierEvmRuntime> {
    const rt = new VernierEvmRuntime();
    await rt.initialize();
    return rt;
  }

  private async initialize() {
    const common = createCustomCommon({ chainId: DEVNET_CHAIN_ID }, Mainnet, {
      hardfork: Hardfork.Cancun
    });

    this.evm = await createEVM({
      common,
      allowUnlimitedContractSize: true
    });

    // Seed funded EOAs
    for (const addr of [DEVNET_DEPLOYER, DEVNET_TRADER, DEVNET_TRADE_AGENT, DEVNET_KEEPER]) {
      const addressObj = createAddressFromString(addr);
      const account = new Account(0n, 10_000n * 10n ** 18n);
      await this.evm.stateManager.putAccount(addressObj, account);
    }

    // Install system precompile/predeploy runtime bytecodes at exact Elysium system addresses
    await this.evm.stateManager.putCode(
      createAddressFromString(ELYSIUM_SYSTEM_ADDRESSES.arbSys),
      hexToBytes(artifacts.MockArbSys.deployedBytecode)
    );
    await this.evm.stateManager.putCode(
      createAddressFromString(ELYSIUM_SYSTEM_ADDRESSES.el1Read),
      hexToBytes(artifacts.MockEL1Read.deployedBytecode)
    );
    await this.evm.stateManager.putCode(
      createAddressFromString(ELYSIUM_SYSTEM_ADDRESSES.coreWriter),
      hexToBytes(artifacts.MockElysiumCoreWriter.deployedBytecode)
    );

    // Initialize MockArbSys starting L2 Orbit block & chain ID
    await this.callContract({
      caller: DEVNET_DEPLOYER,
      to: ELYSIUM_SYSTEM_ADDRESSES.arbSys,
      abi: artifacts.MockArbSys.abi,
      functionName: "setArbState",
      args: [12_480_100n, BigInt(DEVNET_CHAIN_ID)]
    });

    // Deploy pluggable precompile adapters isolating VernierEngine from evolving official ABIs
    this.bookAdapterAddress = await this.deployContract(
      DEVNET_DEPLOYER,
      artifacts.EL1ReadBookAdapter.abi,
      artifacts.EL1ReadBookAdapter.bytecode,
      [ELYSIUM_SYSTEM_ADDRESSES.el1Read]
    );
    this.executionAdapterAddress = await this.deployContract(
      DEVNET_DEPLOYER,
      artifacts.CoreWriterExecutionAdapter.abi,
      artifacts.CoreWriterExecutionAdapter.bytecode,
      [ELYSIUM_SYSTEM_ADDRESSES.coreWriter]
    );

    // Deploy VernierRegimeVerifier with EIP-712 CoinGecko oracle signer
    this.regimeSignerAddress = getRegimeSignerAccount().address;
    this.verifierAddress = await this.deployContract(
      DEVNET_DEPLOYER,
      artifacts.VernierRegimeVerifier.abi,
      artifacts.VernierRegimeVerifier.bytecode,
      [this.regimeSignerAddress]
    );

    // Deploy VernierEngine pointing to pluggable adapters
    this.engineAddress = await this.deployContract(
      DEVNET_DEPLOYER,
      artifacts.VernierEngine.abi,
      artifacts.VernierEngine.bytecode,
      [this.bookAdapterAddress, this.executionAdapterAddress, this.verifierAddress]
    );

    // Wire VernierEngine callback relay into CoreWriterExecutionAdapter
    await this.callContract({
      caller: DEVNET_DEPLOYER,
      to: this.executionAdapterAddress,
      abi: artifacts.CoreWriterExecutionAdapter.abi,
      functionName: "setEngine",
      args: [this.engineAddress]
    });

    // Pre-authorize trader's HyperCore trade-only API agent on ElysiumCoreWriter and bind in VernierEngine
    await this.authorizeAgentOnHyperCore(DEVNET_TRADER, DEVNET_TRADE_AGENT, true);
    await this.bindTradeAgent(DEVNET_TRADER, DEVNET_TRADE_AGENT, false);
  }

  private nextTxHash(label: string): `0x${string}` {
    this.txSequence++;
    return keccak256(toHex(`vernier-evm-tx-${this.txSequence}-${label}-${Date.now()}`));
  }

  private async deployContract(
    caller: `0x${string}`,
    abi: Abi,
    bytecode: `0x${string}`,
    args: unknown[]
  ): Promise<`0x${string}`> {
    const deployData = encodeDeployData({ abi, bytecode, args });
    const res = await this.evm.runCall({
      caller: createAddressFromString(caller),
      origin: createAddressFromString(caller),
      data: hexToBytes(deployData),
      gasLimit: 20_000_000n
    });

    if (res.execResult.exceptionError || !res.createdAddress) {
      throw new Error(
        `Contract deployment failed: ${res.execResult.exceptionError?.error ?? "missing createdAddress"}`
      );
    }

    return res.createdAddress.toString() as `0x${string}`;
  }

  public async callContract<T = any>(params: {
    caller: `0x${string}`;
    to: `0x${string}`;
    abi: Abi;
    functionName: string;
    args?: unknown[];
    isStatic?: boolean;
  }): Promise<DecodedCallOutput<T>> {
    const calldata = encodeFunctionData({
      abi: params.abi,
      functionName: params.functionName,
      args: params.args ?? []
    });

    const res = await this.evm.runCall({
      caller: createAddressFromString(params.caller),
      origin: createAddressFromString(params.caller),
      to: createAddressFromString(params.to),
      data: hexToBytes(calldata),
      gasLimit: 15_000_000n,
      isStatic: params.isStatic ?? false
    });

    if (res.execResult.exceptionError) {
      const revertHex = bytesToHex(res.execResult.returnValue);
      let decodedMessage: string = String(res.execResult.exceptionError.error);

      if (revertHex && revertHex !== "0x") {
        for (const contractKey of [
          "VernierEngine",
          "VernierRegimeVerifier",
          "CoreWriterExecutionAdapter",
          "MockElysiumCoreWriter"
        ]) {
          try {
            const errDecoded = decodeErrorResult({
              abi: artifacts[contractKey].abi,
              data: revertHex
            });
            decodedMessage = `${errDecoded.errorName}(${(errDecoded.args ?? [])
              .map((a) => String(a))
              .join(", ")})`;
            break;
          } catch {
            // Try next ABI
          }
        }
      }
      throw new Error(`EVM Revert: ${decodedMessage}`);
    }

    const retHex = bytesToHex(res.execResult.returnValue);
    let returnValue: any = undefined;
    if (retHex && retHex !== "0x") {
      returnValue = decodeFunctionResult({
        abi: params.abi,
        functionName: params.functionName,
        data: retHex
      });
    }

    const rawLogs: Log[] = res.execResult.logs ?? [];
    const viemLogs = rawLogs.map((l) => ({
      address: bytesToHex(l[0]) as `0x${string}`,
      topics: l[1].map((t) => bytesToHex(t)) as [`0x${string}`, ...`0x${string}`[]],
      data: bytesToHex(l[2]) as `0x${string}`
    }));

    const combinedAbi = [
      ...artifacts.VernierEngine.abi,
      ...artifacts.VernierRegimeVerifier.abi,
      ...artifacts.MockElysiumCoreWriter.abi
    ] as Abi;

    const parsed = parseEventLogs({
      abi: combinedAbi,
      logs: viemLogs as any,
      strict: false
    });

    const logs = parsed.map((p: any) => ({
      eventName: String(p.eventName),
      args: (p.args ?? {}) as Record<string, any>,
      address: p.address as `0x${string}`
    }));

    return {
      returnValue: returnValue as T,
      gasUsed: Number(res.execResult.executionGasUsed),
      txHash: this.nextTxHash(params.functionName),
      logs
    };
  }

  public async getArbBlockNumber(): Promise<number> {
    const out = await this.callContract<bigint>({
      caller: DEVNET_TRADER,
      to: ELYSIUM_SYSTEM_ADDRESSES.arbSys,
      abi: artifacts.MockArbSys.abi,
      functionName: "arbBlockNumber",
      isStatic: true
    });
    return Number(out.returnValue);
  }

  public async advanceArbBlocks(delta = 1): Promise<number> {
    const out = await this.callContract<bigint>({
      caller: DEVNET_DEPLOYER,
      to: ELYSIUM_SYSTEM_ADDRESSES.arbSys,
      abi: artifacts.MockArbSys.abi,
      functionName: "advanceArbBlocks",
      args: [BigInt(delta)]
    });
    return Number(out.returnValue);
  }

  public async authorizeAgentOnHyperCore(
    trader: `0x${string}`,
    agent: `0x${string}`,
    allowed: boolean
  ) {
    await this.callContract({
      caller: DEVNET_DEPLOYER,
      to: ELYSIUM_SYSTEM_ADDRESSES.coreWriter,
      abi: artifacts.MockElysiumCoreWriter.abi,
      functionName: "authorizeTradeAgent",
      args: [trader, agent, allowed]
    });
  }

  public async bindTradeAgent(
    trader: `0x${string}` = DEVNET_TRADER,
    agent: `0x${string}` = DEVNET_TRADE_AGENT,
    recordLedger = true
  ) {
    const out = await this.callContract({
      caller: trader,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "bindTradeAgent",
      args: [agent]
    });

    if (recordLedger) {
      const arbBlock = await this.getArbBlockNumber();
      this.txLedger.unshift({
        txHash: out.txHash,
        action: "bindTradeAgent",
        arbBlockNumber: arbBlock,
        hcBlockNumber: 0,
        gasUsed: out.gasUsed,
        eventName: "TradeAgentBound",
        summary: `Registered HyperCore trade only agent ${agent.slice(0, 8)}...`,
        status: "success",
        timestampMs: Date.now()
      });
    }
    return out;
  }

  public async syncOrderBookToEL1Read(book: HyperCoreBookFeed) {
    const padLevels = (levels: HyperCoreBookFeed["bids"]) => {
      const arr = [];
      for (let i = 0; i < 5; i++) {
        const l = levels[i];
        arr.push({
          priceE8: l ? BigInt(l.priceE8) : 0n,
          sizeE8: l ? BigInt(l.sizeE8) : 0n
        });
      }
      return arr;
    };

    const snapshotStruct = {
      assetId: book.assetId,
      midPriceE8: toE8(book.midPrice),
      markPriceE8: toE8(book.markPrice),
      spreadBps: book.spreadBps,
      hcBlockNumber: BigInt(book.hcBlockNumber),
      hcTimestampMs: BigInt(book.hcTimestampMs),
      bids: padLevels(book.bids),
      asks: padLevels(book.asks)
    };

    await this.callContract({
      caller: DEVNET_DEPLOYER,
      to: ELYSIUM_SYSTEM_ADDRESSES.el1Read,
      abi: artifacts.MockEL1Read.abi,
      functionName: "setOrderBook",
      args: [snapshotStruct]
    });
  }

  public async adjustHyperCorePosition(
    trader: `0x${string}`,
    assetId: number,
    deltaSziE8: bigint,
    fillPriceE8: bigint,
    hcBlockNumber: bigint,
    hcTimestampMs: bigint
  ) {
    await this.callContract({
      caller: DEVNET_DEPLOYER,
      to: ELYSIUM_SYSTEM_ADDRESSES.el1Read,
      abi: artifacts.MockEL1Read.abi,
      functionName: "adjustPositionDelta",
      args: [trader, assetId, deltaSziE8, fillPriceE8, hcBlockNumber, hcTimestampMs]
    });
  }

  public async createMandate(params: {
    trader?: `0x${string}`;
    assetId: number;
    isBuy: boolean;
    sizeCommitment: `0x${string}`;
    maxSlippageBps: number;
    maxDepthParticipationBps: number;
    maxSpreadBps: number;
    maxCrossVenueDislocationBps: number;
    minSliceSizeE8: bigint;
    maxSliceSizeE8: bigint;
    maxCumulativeSizeE8?: bigint;
    maxSequencerLagMs?: bigint;
    callbackTimeoutArbBlocks?: bigint;
    expiryTimestampMs?: bigint;
    referenceWallClockMs?: bigint;
    hcBlockNumber?: number;
  }): Promise<{ mandateId: number; output: DecodedCallOutput<bigint> }> {
    await this.advanceArbBlocks(1);
    const nowMs = params.referenceWallClockMs ?? BigInt(Date.now());
    const structArg = {
      assetId: params.assetId,
      isBuy: params.isBuy,
      sizeCommitment: params.sizeCommitment,
      maxSlippageBps: params.maxSlippageBps,
      maxDepthParticipationBps: params.maxDepthParticipationBps,
      maxSpreadBps: params.maxSpreadBps,
      maxCrossVenueDislocationBps: params.maxCrossVenueDislocationBps,
      minSliceSizeE8: params.minSliceSizeE8,
      maxSliceSizeE8: params.maxSliceSizeE8,
      maxCumulativeSizeE8: params.maxCumulativeSizeE8 ?? params.maxSliceSizeE8 * 10n,
      maxSequencerLagMs: params.maxSequencerLagMs ?? 4000n,
      callbackTimeoutArbBlocks: params.callbackTimeoutArbBlocks ?? 15n,
      expiryTimestampMs: params.expiryTimestampMs ?? nowMs + 3_600_000n,
      referenceWallClockMs: nowMs
    };

    const out = await this.callContract<bigint>({
      caller: params.trader ?? DEVNET_TRADER,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "createMandate",
      args: [structArg]
    });

    const mandateId = Number(out.returnValue);
    this.activeMandateId = mandateId;
    const arbBlock = await this.getArbBlockNumber();
    const asset = getAssetById(params.assetId);

    this.txLedger.unshift({
      txHash: out.txHash,
      action: "createMandate",
      arbBlockNumber: arbBlock,
      hcBlockNumber: params.hcBlockNumber ?? 0,
      gasUsed: out.gasUsed,
      eventName: "MandateCreated",
      summary: `Committed sealed ${params.isBuy ? "BUY" : "SELL"} ${asset.symbol} iceberg mandate #${mandateId}`,
      status: "success",
      timestampMs: Date.now()
    });

    return { mandateId, output: out };
  }

  public async sampleBookDepth(mandateId: number, hcBlockNumber = 0) {
    await this.advanceArbBlocks(1);
    const out = await this.callContract<bigint>({
      caller: DEVNET_KEEPER,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "sampleBookDepth",
      args: [BigInt(mandateId)]
    });

    const arbBlock = await this.getArbBlockNumber();
    this.txLedger.unshift({
      txHash: out.txHash,
      action: "sampleBookDepth",
      arbBlockNumber: arbBlock,
      hcBlockNumber,
      gasUsed: out.gasUsed,
      eventName: "DepthSampleRecorded",
      summary: `Recorded 100 ms depth ring sample (persisted min ${fromE8(out.returnValue).toFixed(2)})`,
      status: "success",
      timestampMs: Date.now()
    });

    return out;
  }

  public async executeSliceWithRegime(params: {
    mandateId: number;
    keeperRequestedCapE8: bigint;
    regimeFeed: CoinGeckoRegimeFeed;
    book: HyperCoreBookFeed;
    settleCallbackImmediately?: boolean;
    customSignatureOverride?: `0x${string}`;
    referenceWallClockMs?: bigint;
  }) {
    await this.advanceArbBlocks(1);
    const signed = await signCoinGeckoRegimeAttestation(
      params.regimeFeed,
      DEVNET_CHAIN_ID,
      this.verifierAddress
    );

    const wallClockMs = params.referenceWallClockMs ?? BigInt(Date.now());
    const out = await this.callContract<`0x${string}`>({
      caller: DEVNET_KEEPER,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "executeSlice",
      args: [
        BigInt(params.mandateId),
        params.keeperRequestedCapE8,
        signed.attestation,
        params.customSignatureOverride ?? signed.signature,
        wallClockMs
      ]
    });

    const arbBlock = await this.getArbBlockNumber();
    const pausedEvt = out.logs.find((l) => l.eventName === "SlicePaused");
    const emittedEvt = out.logs.find((l) => l.eventName === "SliceIntentEmitted");

    if (pausedEvt) {
      const reasonCode = Number(pausedEvt.args.reason ?? 0);
      const reasonName = PAUSE_REASONS[reasonCode] ?? "SAFEGUARD_TRIPPED";
      this.txLedger.unshift({
        txHash: out.txHash,
        action: "executeSlice",
        arbBlockNumber: arbBlock,
        hcBlockNumber: params.book.hcBlockNumber,
        gasUsed: out.gasUsed,
        eventName: `SlicePaused(${reasonName})`,
        summary: `Safeguard halted child slice on chain due to ${reasonName.replace(/_/g, " ").toLowerCase()}`,
        status: "paused",
        timestampMs: Date.now()
      });
      return { intentId: out.returnValue, pausedReason: reasonName, sliceOut: out, settleOut: null };
    }

    const intentId = out.returnValue;
    const childSize = emittedEvt ? fromE8(emittedEvt.args.childSizeE8) : 0;
    const limitPx = emittedEvt ? fromE8(emittedEvt.args.limitPriceE8) : 0;

    this.txLedger.unshift({
      txHash: out.txHash,
      action: "executeSlice",
      arbBlockNumber: arbBlock,
      hcBlockNumber: params.book.hcBlockNumber,
      gasUsed: out.gasUsed,
      eventName: "SliceIntentEmitted",
      summary: `Emitted IOC child intent for ${childSize.toFixed(3)} ${params.book.symbol} capped at $${limitPx.toFixed(3)}`,
      status: "success",
      timestampMs: Date.now()
    });

    let settleOut: DecodedCallOutput | null = null;
    if (params.settleCallbackImmediately !== false && intentId && !/^0x0+$/.test(intentId)) {
      await this.advanceArbBlocks(1);
      settleOut = await this.callContract({
        caller: DEVNET_KEEPER,
        to: ELYSIUM_SYSTEM_ADDRESSES.coreWriter,
        abi: artifacts.MockElysiumCoreWriter.abi,
        functionName: "settleIntentAgainstBook",
        args: [intentId, ELYSIUM_SYSTEM_ADDRESSES.el1Read]
      });

      const cbEvt = settleOut.logs.find((l) => l.eventName === "CallbackReconciled");
      const filled = cbEvt ? fromE8(cbEvt.args.filledSizeE8) : 0;
      const fillPx = cbEvt ? fromE8(cbEvt.args.avgFillPriceE8) : 0;
      const settleArbBlock = await this.getArbBlockNumber();

      this.txLedger.unshift({
        txHash: settleOut.txHash,
        action: "onCoreWriterCallback",
        arbBlockNumber: settleArbBlock,
        hcBlockNumber: params.book.hcBlockNumber + 1,
        gasUsed: settleOut.gasUsed,
        eventName: "CallbackReconciled",
        summary: `HyperCore callback settled ${filled.toFixed(3)} ${params.book.symbol} @ $${fillPx.toFixed(3)}`,
        status: "success",
        timestampMs: Date.now()
      });
    }

    return { intentId, pausedReason: null, sliceOut: out, settleOut };
  }

  public async triggerDuplicateCallback(
    intentId: `0x${string}`,
    filledSizeE8: bigint,
    avgFillPriceE8: bigint,
    hcBlockNumber: bigint
  ) {
    return this.callContract({
      caller: DEVNET_KEEPER,
      to: ELYSIUM_SYSTEM_ADDRESSES.coreWriter,
      abi: artifacts.MockElysiumCoreWriter.abi,
      functionName: "triggerCustomCallback",
      args: [intentId, 0, filledSizeE8, avgFillPriceE8, hcBlockNumber]
    });
  }

  public async selfHealStuckIntent(mandateId: number, simulateSettledFill = true) {
    const view = await this.getMandateView(mandateId);
    if (!view || view.status !== "IN_FLIGHT") {
      throw new Error("Mandate is not currently locked IN_FLIGHT.");
    }

    if (simulateSettledFill && view.activeIntentSize > 0) {
      const signedDelta = view.isBuy
        ? toE8(view.activeIntentSize)
        : -toE8(view.activeIntentSize);
      await this.adjustHyperCorePosition(
        view.trader,
        view.assetId,
        signedDelta,
        toE8(view.arrivalMidUsd),
        BigInt(view.lastHcBlock + 2),
        BigInt(Date.now())
      );
    }

    // Advance Elysium Orbit blocks past callbackTimeoutArbBlocks
    await this.advanceArbBlocks(20);

    const out = await this.callContract({
      caller: DEVNET_KEEPER,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "reconcileStuckIntentViaEL1Read",
      args: [BigInt(mandateId)]
    });

    const healedEvt = out.logs.find((l) => l.eventName === "IntentSelfHealedViaEL1Read");
    const inferred = healedEvt ? fromE8(healedEvt.args.inferredFilledSizeE8) : 0;
    const arbBlock = await this.getArbBlockNumber();

    this.txLedger.unshift({
      txHash: out.txHash,
      action: "reconcileStuckIntentViaEL1Read",
      arbBlockNumber: arbBlock,
      hcBlockNumber: view.lastHcBlock + 2,
      gasUsed: out.gasUsed,
      eventName: "IntentSelfHealedViaEL1Read",
      summary: `Recovered dropped callback by reading +${inferred.toFixed(3)} ${view.assetSymbol} HyperCore position delta via EL1Read`,
      status: "healed",
      timestampMs: Date.now()
    });

    return out;
  }

  public async revealAndCompleteMandate(params: {
    mandateId: number;
    totalSizeE8: bigint;
    salt: `0x${string}`;
    scheduleSeed: `0x${string}`;
  }) {
    await this.advanceArbBlocks(1);
    const out = await this.callContract({
      caller: DEVNET_TRADER,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "revealAndCompleteMandate",
      args: [BigInt(params.mandateId), params.totalSizeE8, params.salt, params.scheduleSeed]
    });

    const evt = out.logs.find((l) => l.eventName === "MandateRevealedAndCompleted");
    const savedBps = evt ? Number(evt.args.slippageSavedVsSweepBps ?? 0) : 0;
    const arbBlock = await this.getArbBlockNumber();

    this.txLedger.unshift({
      txHash: out.txHash,
      action: "revealAndCompleteMandate",
      arbBlockNumber: arbBlock,
      hcBlockNumber: 0,
      gasUsed: out.gasUsed,
      eventName: "MandateRevealedAndCompleted",
      summary: `Verified keccak256 parent size commitment and minted TCA proof (+${savedBps} bps saved vs sweep)`,
      status: "success",
      timestampMs: Date.now()
    });

    return out;
  }

  public async cancelMandate(mandateId: number) {
    await this.advanceArbBlocks(1);
    const out = await this.callContract({
      caller: DEVNET_TRADER,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "cancelMandate",
      args: [BigInt(mandateId)]
    });

    const arbBlock = await this.getArbBlockNumber();
    this.txLedger.unshift({
      txHash: out.txHash,
      action: "cancelMandate",
      arbBlockNumber: arbBlock,
      hcBlockNumber: 0,
      gasUsed: out.gasUsed,
      eventName: "MandateCancelled",
      summary: `Cancelled mandate #${mandateId} on chain`,
      status: "paused",
      timestampMs: Date.now()
    });

    return out;
  }

  public async getMandateView(mandateId: number): Promise<DevnetMandateView | null> {
    const rawMandate = await this.callContract<any>({
      caller: DEVNET_TRADER,
      to: this.engineAddress,
      abi: artifacts.VernierEngine.abi,
      functionName: "mandates",
      args: [BigInt(mandateId)],
      isStatic: true
    });

    const m = rawMandate.returnValue;
    // viem decodes multi-output tuple from public mapping getter as an array
    const trader = m[0] as `0x${string}`;
    const statusIdx = Number(m[4]);
    if (statusIdx === 0) return null;

    const assetId = Number(m[2]);
    const asset = getAssetById(assetId);

    const [ringOut, tcaOut] = await Promise.all([
      this.callContract<any>({
        caller: DEVNET_TRADER,
        to: this.engineAddress,
        abi: artifacts.VernierEngine.abi,
        functionName: "getDepthRing",
        args: [BigInt(mandateId)],
        isStatic: true
      }),
      this.callContract<any>({
        caller: DEVNET_TRADER,
        to: this.engineAddress,
        abi: artifacts.VernierEngine.abi,
        functionName: "getTcaReport",
        args: [BigInt(mandateId)],
        isStatic: true
      })
    ]);

    const tca = tcaOut.returnValue;
    const arrivalMidUsd = fromE8(tca.arrivalMidE8);
    const achievedVwapUsd = fromE8(tca.achievedVwapE8);
    const naiveSweepVwapUsd = fromE8(tca.naiveSweepVwapE8);
    const executedSize = fromE8(tca.executedSizeE8);
    const slippageSavedUsd = Math.max(0, Math.abs(naiveSweepVwapUsd - achievedVwapUsd) * executedSize);

    return {
      mandateId,
      trader,
      tradeAgent: m[1] as `0x${string}`,
      assetId,
      assetSymbol: asset.symbol,
      isBuy: Boolean(m[3]),
      status: STATUS_NAMES[statusIdx] ?? "NONE",
      sizeCommitment: m[5] as `0x${string}`,
      arrivalMidUsd: fromE8(m[6]),
      arrivalHcBlock: Number(m[7]),
      lastHcBlock: Number(m[8]),
      arrivalArbBlock: Number(m[9]),
      maxSlippageBps: Number(m[10]),
      maxDepthParticipationBps: Number(m[11]),
      maxSpreadBps: Number(m[12]),
      maxCrossVenueDislocationBps: Number(m[13]),
      minSliceSize: fromE8(m[14]),
      maxSliceSize: fromE8(m[15]),
      maxCumulativeSize: fromE8(m[30]),
      executedSize: fromE8(m[19]),
      executedNotionalUsd: fromE8(m[20]),
      revealedTotalSize: fromE8(m[21]),
      slicesSubmitted: Number(m[23]),
      slicesFilled: Number(m[24]),
      slicesPaused: Number(m[25]),
      activeIntentId: m[26] as `0x${string}`,
      activeIntentSize: fromE8(m[27]),
      inFlightSinceArbBlock: Number(m[28]),
      depthRing: (ringOut.returnValue as any[]).map((slot) => ({
        arbBlock: Number(slot.arbBlock),
        executableDepthSize: fromE8(slot.executableDepthE8)
      })),
      tca: {
        arrivalMidUsd,
        achievedVwapUsd,
        naiveSweepVwapUsd,
        executedSize,
        revealedTotalSize: fromE8(tca.revealedTotalSizeE8),
        implementationShortfallBps: Number(tca.implementationShortfallBps),
        slippageSavedVsSweepBps: Number(tca.slippageSavedVsSweepBps),
        slippageSavedUsd,
        slicesFilled: Number(tca.slicesFilled),
        slicesPaused: Number(tca.slicesPaused)
      }
    };
  }

  public async buildStateSnapshot(
    book: HyperCoreBookFeed,
    regime: CoinGeckoRegimeFeed,
    activeScenario: AnomalyScenario
  ): Promise<DevnetStateResponse> {
    const [arbBlockNumber, boundOut, activeMandate] = await Promise.all([
      this.getArbBlockNumber(),
      this.callContract<`0x${string}`>({
        caller: DEVNET_TRADER,
        to: this.engineAddress,
        abi: artifacts.VernierEngine.abi,
        functionName: "boundTradeAgents",
        args: [DEVNET_TRADER],
        isStatic: true
      }),
      this.activeMandateId ? this.getMandateView(this.activeMandateId) : Promise.resolve(null)
    ]);

    return {
      chainId: DEVNET_CHAIN_ID,
      arbBlockNumber,
      contracts: {
        arbSys: ELYSIUM_SYSTEM_ADDRESSES.arbSys,
        el1Read: ELYSIUM_SYSTEM_ADDRESSES.el1Read,
        coreWriter: ELYSIUM_SYSTEM_ADDRESSES.coreWriter,
        regimeVerifier: this.verifierAddress,
        vernierEngine: this.engineAddress
      },
      traderAddress: DEVNET_TRADER,
      tradeAgentAddress: DEVNET_TRADE_AGENT,
      regimeSignerAddress: this.regimeSignerAddress,
      agentBound: boundOut.returnValue.toLowerCase() === DEVNET_TRADE_AGENT.toLowerCase(),
      activeMandate,
      book,
      regime,
      txLedger: this.txLedger.slice(0, 25),
      activeScenario
    };
  }
}

const globalForVernier = globalThis as unknown as {
  __vernierRuntimePromise?: Promise<VernierEvmRuntime>;
};

export function getSharedVernierRuntime(): Promise<VernierEvmRuntime> {
  if (!globalForVernier.__vernierRuntimePromise) {
    globalForVernier.__vernierRuntimePromise = VernierEvmRuntime.create();
  }
  return globalForVernier.__vernierRuntimePromise;
}
