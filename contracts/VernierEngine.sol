// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "./interfaces/IArbSys.sol";
import "./interfaces/IEL1Read.sol";
import "./interfaces/IElysiumCoreWriter.sol";
import "./VernierRegimeVerifier.sol";

/// @title VernierEngine
/// @notice Non-custodial, sealed-iceberg, depth-calibrated execution engine for HyperCore built on Elysium L2.
/// @dev Combines sub-second EL1Read 3-block depth persistence (defeating 200 ms HyperCore book spoofing),
///      commit-reveal parent order commitments (preventing whale size leakage), EIP-712 signed CoinGecko
///      cross-venue regime safeguards, and self-healing ElysiumCoreWriter async callbacks.
contract VernierEngine is IElysiumCoreCallback {
    address public constant ARB_SYS = 0x0000000000000000000000000000000000000064;
    address public constant DEFAULT_EL1_READ = 0x0000000000000000000000000000000000000800;
    address public constant DEFAULT_CORE_WRITER = 0x0000000000000000000000000000000000000801;

    error InvalidAgentAuthorization();
    error InvalidMandateConfig();
    error StaleArrivalSnapshot(uint64 hcTimestampMs, uint64 wallClockMs);
    error MandateNotActive(uint256 mandateId, MandateStatus currentStatus);
    error IntentAlreadyInFlight(uint256 mandateId, bytes32 activeIntentId);
    error UnauthorizedTrader(address caller, address trader);
    error UnauthorizedCoreWriter(address caller);
    error CallbackTimeoutNotReached(uint256 currentArbBlock, uint256 unlockArbBlock);
    error MandateNotInFlight(uint256 mandateId);
    error CommitmentMismatch(bytes32 expectedCommitment, bytes32 actualCommitment);
    error IncompleteExecutionForFullReveal(uint256 executedE8, uint256 committedTotalE8);
    error CumulativeCapReached(uint256 mandateId, uint256 executedE8, uint256 maxCumulativeSizeE8);
    error RevealedSizeExceedsCap(uint256 totalSizeE8, uint256 maxCumulativeSizeE8);

    enum MandateStatus {
        NONE,
        ACTIVE,
        IN_FLIGHT,
        COMPLETED,
        CANCELLED
    }

    enum PauseReason {
        NONE,
        STALE_EL1_DATA,
        STALE_COINGECKO_REGIME,
        COINGECKO_DISLOCATION,
        SPREAD_TOO_WIDE,
        THIN_BOOK_DEPTH,
        EXPIRED_MANDATE
    }

    struct CreateMandateParams {
        uint32 assetId;
        bool isBuy;
        bytes32 sizeCommitment;
        uint32 maxSlippageBps;
        uint32 maxDepthParticipationBps;
        uint32 maxSpreadBps;
        uint32 maxCrossVenueDislocationBps;
        uint256 minSliceSizeE8;
        uint256 maxSliceSizeE8;
        uint256 maxCumulativeSizeE8;
        uint64 maxSequencerLagMs;
        uint64 callbackTimeoutArbBlocks;
        uint64 expiryTimestampMs;
        uint64 referenceWallClockMs;
    }

    struct Mandate {
        address trader;
        address tradeAgent;
        uint32 assetId;
        bool isBuy;
        MandateStatus status;
        bytes32 sizeCommitment;
        uint256 arrivalMidE8;
        uint64 arrivalHcBlock;
        uint64 lastHcBlock;
        uint256 arrivalArbBlock;
        uint32 maxSlippageBps;
        uint32 maxDepthParticipationBps;
        uint32 maxSpreadBps;
        uint32 maxCrossVenueDislocationBps;
        uint256 minSliceSizeE8;
        uint256 maxSliceSizeE8;
        uint64 maxSequencerLagMs;
        uint64 callbackTimeoutArbBlocks;
        uint64 expiryTimestampMs;
        uint256 executedSizeE8;
        uint256 executedNotionalUsdE8;
        uint256 revealedTotalSizeE8;
        uint256 naiveSweepBenchmarkVwapE8;
        uint32 slicesSubmitted;
        uint32 slicesFilled;
        uint32 slicesPaused;
        bytes32 activeIntentId;
        uint256 activeIntentSizeE8;
        uint256 inFlightSinceArbBlock;
        int256 lastKnownPositionSziE8;
        uint256 maxCumulativeSizeE8;
    }

    struct DepthSample {
        uint256 arbBlock;
        uint256 executableDepthE8;
    }

    struct IntentRecord {
        uint256 mandateId;
        uint256 requestedSizeE8;
        uint256 limitPriceE8;
        uint256 clientNonce;
        bool exists;
        bool processed;
    }

    struct TcaReport {
        uint256 arrivalMidE8;
        uint256 achievedVwapE8;
        uint256 naiveSweepVwapE8;
        uint256 executedSizeE8;
        uint256 revealedTotalSizeE8;
        int32 implementationShortfallBps;
        int32 slippageSavedVsSweepBps;
        uint32 slicesFilled;
        uint32 slicesPaused;
    }

    address public immutable el1Read;
    address public immutable coreWriter;
    VernierRegimeVerifier public immutable regimeVerifier;

    uint256 public nextMandateId = 1;
    uint256 public nextClientNonce = 1;

    mapping(address => address) public boundTradeAgents;
    mapping(uint256 => Mandate) public mandates;
    mapping(uint256 => DepthSample[3]) private _depthRings;
    mapping(uint256 => uint8) private _depthRingCursor;
    mapping(uint256 => IEL1Read.Level[5]) private _arrivalBookSide;
    mapping(bytes32 => IntentRecord) public intents;

    event TradeAgentBound(address indexed trader, address indexed tradeAgent);
    event MandateCreated(
        uint256 indexed mandateId,
        address indexed trader,
        uint32 indexed assetId,
        bool isBuy,
        bytes32 sizeCommitment,
        uint256 arrivalMidE8,
        uint64 arrivalHcBlock,
        uint256 arrivalArbBlock
    );
    event DepthSampleRecorded(
        uint256 indexed mandateId,
        uint256 arbBlock,
        uint64 hcBlock,
        uint256 liveDepthE8,
        uint256 persistedMinDepthE8
    );
    event SlicePaused(
        uint256 indexed mandateId,
        PauseReason indexed reason,
        uint256 metricValue,
        uint256 el1MidPriceE8,
        uint256 cgGlobalVwapE8
    );
    event SliceIntentEmitted(
        uint256 indexed mandateId,
        bytes32 indexed intentId,
        uint256 clientNonce,
        uint256 childSizeE8,
        uint256 limitPriceE8,
        uint256 liveDepthE8,
        uint256 persistedDepthE8,
        uint32 cgSliceFactorBps
    );
    event CallbackReconciled(
        uint256 indexed mandateId,
        bytes32 indexed intentId,
        IElysiumCoreWriter.FillStatus status,
        uint256 filledSizeE8,
        uint256 avgFillPriceE8,
        uint256 cumulativeSizeE8,
        uint256 achievedVwapE8
    );
    event DuplicateCallbackIgnored(bytes32 indexed intentId, uint256 clientNonce);
    event IntentSelfHealedViaEL1Read(
        uint256 indexed mandateId,
        bytes32 indexed intentId,
        uint256 inferredFilledSizeE8,
        uint256 markReferencePriceE8,
        uint64 hcBlockNumber
    );
    event MandateCancelled(uint256 indexed mandateId, uint256 executedSizeE8);
    event MandateRevealedAndCompleted(
        uint256 indexed mandateId,
        uint256 revealedTotalSizeE8,
        uint256 achievedVwapE8,
        uint256 naiveSweepVwapE8,
        int32 implementationShortfallBps,
        int32 slippageSavedVsSweepBps
    );

    constructor(address el1ReadAddr, address coreWriterAddr, address regimeVerifierAddr) {
        el1Read = el1ReadAddr == address(0) ? DEFAULT_EL1_READ : el1ReadAddr;
        coreWriter = coreWriterAddr == address(0) ? DEFAULT_CORE_WRITER : coreWriterAddr;
        regimeVerifier = VernierRegimeVerifier(regimeVerifierAddr);
    }

    /// @notice Registers the user's HyperCore trade-only API agent verified through ElysiumCoreWriter.
    /// @dev Custody never moves to Vernier; HyperCore enforces that trade-only agents cannot withdraw.
    function bindTradeAgent(address tradeAgent) external {
        if (tradeAgent == address(0) || !IElysiumCoreWriter(coreWriter).isAgentAuthorized(msg.sender, tradeAgent)) {
            revert InvalidAgentAuthorization();
        }
        boundTradeAgents[msg.sender] = tradeAgent;
        emit TradeAgentBound(msg.sender, tradeAgent);
    }

    /// @notice Creates a sealed-iceberg execution mandate hiding parent totalSize behind a hash commitment.
    function createMandate(CreateMandateParams calldata p) external returns (uint256 mandateId) {
        address agent = boundTradeAgents[msg.sender];
        if (agent == address(0) || !IElysiumCoreWriter(coreWriter).isAgentAuthorized(msg.sender, agent)) {
            revert InvalidAgentAuthorization();
        }
        if (
            p.sizeCommitment == bytes32(0) ||
            p.maxSlippageBps == 0 ||
            p.maxSlippageBps > 2000 ||
            p.maxDepthParticipationBps == 0 ||
            p.maxDepthParticipationBps > 10_000 ||
            p.minSliceSizeE8 == 0 ||
            p.maxSliceSizeE8 < p.minSliceSizeE8 ||
            p.maxCumulativeSizeE8 < p.minSliceSizeE8 ||
            p.maxSequencerLagMs == 0 ||
            p.expiryTimestampMs <= p.referenceWallClockMs
        ) {
            revert InvalidMandateConfig();
        }

        IEL1Read.OrderBookSnapshot memory snap = IEL1Read(el1Read).getOrderBook(p.assetId);
        if (snap.midPriceE8 == 0 || p.referenceWallClockMs > snap.hcTimestampMs + p.maxSequencerLagMs) {
            revert StaleArrivalSnapshot(snap.hcTimestampMs, p.referenceWallClockMs);
        }

        IEL1Read.UserPosition memory pos = IEL1Read(el1Read).getUserPosition(msg.sender, p.assetId);
        uint256 arbBlock = _arbBlockNumber();

        mandateId = nextMandateId++;
        Mandate storage m = mandates[mandateId];
        m.trader = msg.sender;
        m.tradeAgent = agent;
        m.assetId = p.assetId;
        m.isBuy = p.isBuy;
        m.status = MandateStatus.ACTIVE;
        m.sizeCommitment = p.sizeCommitment;
        m.arrivalMidE8 = snap.midPriceE8;
        m.arrivalHcBlock = snap.hcBlockNumber;
        m.lastHcBlock = snap.hcBlockNumber;
        m.arrivalArbBlock = arbBlock;
        m.maxSlippageBps = p.maxSlippageBps;
        m.maxDepthParticipationBps = p.maxDepthParticipationBps;
        m.maxSpreadBps = p.maxSpreadBps;
        m.maxCrossVenueDislocationBps = p.maxCrossVenueDislocationBps;
        m.minSliceSizeE8 = p.minSliceSizeE8;
        m.maxSliceSizeE8 = p.maxSliceSizeE8;
        m.maxSequencerLagMs = p.maxSequencerLagMs;
        m.callbackTimeoutArbBlocks = p.callbackTimeoutArbBlocks == 0 ? 30 : p.callbackTimeoutArbBlocks;
        m.expiryTimestampMs = p.expiryTimestampMs;
        m.lastKnownPositionSziE8 = pos.sziE8;
        m.maxCumulativeSizeE8 = p.maxCumulativeSizeE8;

        // Snapshot t_0 arrival liquidity ladder for deterministic on-chain TCA benchmark upon reveal
        for (uint256 i = 0; i < 5; i++) {
            _arrivalBookSide[mandateId][i] = p.isBuy ? snap.asks[i] : snap.bids[i];
        }

        uint256 worstPriceE8 = _worstAllowedPrice(snap.midPriceE8, p.maxSlippageBps, p.isBuy);
        uint256 initialDepthE8 = _executableDepthWithinLimit(snap, p.isBuy, worstPriceE8);
        _recordDepthSample(mandateId, arbBlock, snap.hcBlockNumber, initialDepthE8);

        emit MandateCreated(
            mandateId,
            msg.sender,
            p.assetId,
            p.isBuy,
            p.sizeCommitment,
            snap.midPriceE8,
            snap.hcBlockNumber,
            arbBlock
        );
    }

    /// @notice Samples live EL1Read order book depth into the 3-block sub-second anti-spoofing ring buffer.
    function sampleBookDepth(uint256 mandateId) external returns (uint256 persistedDepthE8) {
        Mandate storage m = mandates[mandateId];
        if (m.status != MandateStatus.ACTIVE && m.status != MandateStatus.IN_FLIGHT) {
            revert MandateNotActive(mandateId, m.status);
        }
        IEL1Read.OrderBookSnapshot memory snap = IEL1Read(el1Read).getOrderBook(m.assetId);
        if (snap.hcBlockNumber >= m.lastHcBlock) {
            m.lastHcBlock = snap.hcBlockNumber;
        }
        uint256 worstPriceE8 = _worstAllowedPrice(m.arrivalMidE8, m.maxSlippageBps, m.isBuy);
        uint256 liveDepthE8 = _executableDepthWithinLimit(snap, m.isBuy, worstPriceE8);
        persistedDepthE8 = _recordDepthSample(mandateId, _arbBlockNumber(), snap.hcBlockNumber, liveDepthE8);
    }

    /// @notice Executes one depth-calibrated child order slice if all EL1Read and CoinGecko invariants hold.
    /// @dev Emits SlicePaused and returns bytes32(0) rather than reverting when market microstructure guards
    ///      trip, creating a verifiable on-chain audit record of avoided toxic fills.
    function executeSlice(
        uint256 mandateId,
        uint256 keeperRequestedCapE8,
        VernierRegimeVerifier.RegimeAttestation calldata regime,
        bytes calldata regimeSignature,
        uint64 referenceWallClockMs
    ) external returns (bytes32 intentId) {
        Mandate storage m = mandates[mandateId];
        if (m.status == MandateStatus.IN_FLIGHT) {
            revert IntentAlreadyInFlight(mandateId, m.activeIntentId);
        }
        if (m.status != MandateStatus.ACTIVE) {
            revert MandateNotActive(mandateId, m.status);
        }
        if (m.executedSizeE8 >= m.maxCumulativeSizeE8) {
            revert CumulativeCapReached(mandateId, m.executedSizeE8, m.maxCumulativeSizeE8);
        }

        if (referenceWallClockMs >= m.expiryTimestampMs) {
            m.slicesPaused++;
            emit SlicePaused(mandateId, PauseReason.EXPIRED_MANDATE, referenceWallClockMs, 0, regime.globalVwapE8);
            return bytes32(0);
        }

        IEL1Read.OrderBookSnapshot memory snap = IEL1Read(el1Read).getOrderBook(m.assetId);

        // 1. Sequencer freshness & monotonic HyperCore block check
        if (
            snap.midPriceE8 == 0 ||
            snap.hcBlockNumber < m.lastHcBlock ||
            referenceWallClockMs > snap.hcTimestampMs + m.maxSequencerLagMs
        ) {
            m.slicesPaused++;
            emit SlicePaused(
                mandateId,
                PauseReason.STALE_EL1_DATA,
                snap.hcTimestampMs,
                snap.midPriceE8,
                regime.globalVwapE8
            );
            return bytes32(0);
        }
        m.lastHcBlock = snap.hcBlockNumber;

        // 2. Cryptographic EIP-712 CoinGecko cross-venue regime evaluation
        VernierRegimeVerifier.RegimeDecision memory cg = regimeVerifier.verifyAndEvaluate(
            regime,
            regimeSignature,
            m.assetId,
            m.isBuy,
            snap.midPriceE8,
            m.maxCrossVenueDislocationBps,
            referenceWallClockMs
        );

        if (!cg.isFresh) {
            m.slicesPaused++;
            emit SlicePaused(
                mandateId,
                PauseReason.STALE_COINGECKO_REGIME,
                regime.validUntilMs,
                snap.midPriceE8,
                regime.globalVwapE8
            );
            return bytes32(0);
        }

        if (cg.shouldPauseDislocation) {
            m.slicesPaused++;
            emit SlicePaused(
                mandateId,
                PauseReason.COINGECKO_DISLOCATION,
                cg.unfavorableDislocationBps,
                snap.midPriceE8,
                regime.globalVwapE8
            );
            return bytes32(0);
        }

        // 3. HyperCore local spread guard
        if (snap.spreadBps > m.maxSpreadBps) {
            m.slicesPaused++;
            emit SlicePaused(
                mandateId,
                PauseReason.SPREAD_TOO_WIDE,
                snap.spreadBps,
                snap.midPriceE8,
                regime.globalVwapE8
            );
            return bytes32(0);
        }

        // 4. 3-block sub-second depth persistence filter (defeats 1-block spoofed walls)
        uint256 worstPriceE8 = _worstAllowedPrice(m.arrivalMidE8, m.maxSlippageBps, m.isBuy);
        uint256 liveDepthE8 = _executableDepthWithinLimit(snap, m.isBuy, worstPriceE8);
        uint256 arbBlock = _arbBlockNumber();
        uint256 persistedDepthE8 = _recordDepthSample(mandateId, arbBlock, snap.hcBlockNumber, liveDepthE8);

        uint256 depthShareCapE8 = (persistedDepthE8 * m.maxDepthParticipationBps) / 10_000;
        uint256 regimeMaxSliceE8 = (m.maxSliceSizeE8 * cg.effectiveSliceFactorBps) / 10_000;

        uint256 childSizeE8 = depthShareCapE8 < regimeMaxSliceE8 ? depthShareCapE8 : regimeMaxSliceE8;
        if (keeperRequestedCapE8 > 0 && keeperRequestedCapE8 < childSizeE8) {
            childSizeE8 = keeperRequestedCapE8;
        }
        uint256 remainingHardCapE8 = m.maxCumulativeSizeE8 - m.executedSizeE8;
        if (childSizeE8 > remainingHardCapE8) {
            childSizeE8 = remainingHardCapE8;
        }

        bool isFinalTail = (childSizeE8 == remainingHardCapE8) || (keeperRequestedCapE8 > 0 && childSizeE8 == keeperRequestedCapE8);
        if (childSizeE8 == 0 || (!isFinalTail && childSizeE8 < m.minSliceSizeE8)) {
            m.slicesPaused++;
            emit SlicePaused(
                mandateId,
                PauseReason.THIN_BOOK_DEPTH,
                persistedDepthE8,
                snap.midPriceE8,
                regime.globalVwapE8
            );
            return bytes32(0);
        }

        // 5. Walk live book to derive exact marginal IOC limit price capped strictly by worstPriceE8
        uint256 limitPriceE8 = _deriveMarginalLimitPrice(snap, m.isBuy, childSizeE8, worstPriceE8);

        uint256 nonce = nextClientNonce++;
        IElysiumCoreWriter.OrderIntent memory orderIntent = IElysiumCoreWriter.OrderIntent({
            trader: m.trader,
            tradeAgent: m.tradeAgent,
            assetId: m.assetId,
            isBuy: m.isBuy,
            sizeE8: childSizeE8,
            limitPriceE8: limitPriceE8,
            tif: IElysiumCoreWriter.TimeInForce.IOC,
            reduceOnly: false,
            clientNonce: nonce
        });

        m.status = MandateStatus.IN_FLIGHT;
        m.slicesSubmitted++;
        m.activeIntentSizeE8 = childSizeE8;
        m.inFlightSinceArbBlock = arbBlock;

        intentId = IElysiumCoreWriter(coreWriter).submitOrderIntent(orderIntent);
        m.activeIntentId = intentId;

        intents[intentId] = IntentRecord({
            mandateId: mandateId,
            requestedSizeE8: childSizeE8,
            limitPriceE8: limitPriceE8,
            clientNonce: nonce,
            exists: true,
            processed: false
        });

        emit SliceIntentEmitted(
            mandateId,
            intentId,
            nonce,
            childSizeE8,
            limitPriceE8,
            liveDepthE8,
            persistedDepthE8,
            cg.effectiveSliceFactorBps
        );
    }

    /// @notice Idempotent async callback invoked by ElysiumCoreWriter once HyperCore settles the IOC intent.
    function onCoreWriterCallback(
        bytes32 intentId,
        uint256 clientNonce,
        IElysiumCoreWriter.FillStatus status,
        uint256 filledSizeE8,
        uint256 avgFillPriceE8,
        uint64 hcBlockNumber
    ) external override {
        if (msg.sender != coreWriter) revert UnauthorizedCoreWriter(msg.sender);

        IntentRecord storage rec = intents[intentId];
        if (!rec.exists || rec.processed) {
            emit DuplicateCallbackIgnored(intentId, clientNonce);
            return;
        }

        rec.processed = true;
        Mandate storage m = mandates[rec.mandateId];

        if (hcBlockNumber > m.lastHcBlock) {
            m.lastHcBlock = hcBlockNumber;
        }

        if (filledSizeE8 > 0 && (status == IElysiumCoreWriter.FillStatus.FILLED || status == IElysiumCoreWriter.FillStatus.PARTIAL)) {
            uint256 boundedFillE8 = filledSizeE8 > rec.requestedSizeE8 ? rec.requestedSizeE8 : filledSizeE8;
            m.executedSizeE8 += boundedFillE8;
            m.executedNotionalUsdE8 += (boundedFillE8 * avgFillPriceE8) / 1e8;
            m.slicesFilled++;
            if (m.isBuy) {
                m.lastKnownPositionSziE8 += int256(boundedFillE8);
            } else {
                m.lastKnownPositionSziE8 -= int256(boundedFillE8);
            }
        }

        if (m.status == MandateStatus.IN_FLIGHT && m.activeIntentId == intentId) {
            m.status = MandateStatus.ACTIVE;
            m.activeIntentId = bytes32(0);
            m.activeIntentSizeE8 = 0;
        }

        uint256 vwapE8 = m.executedSizeE8 > 0 ? (m.executedNotionalUsdE8 * 1e8) / m.executedSizeE8 : 0;
        emit CallbackReconciled(rec.mandateId, intentId, status, filledSizeE8, avgFillPriceE8, m.executedSizeE8, vwapE8);
    }

    /// @notice Self-healing escape hatch: if a keeper callback drops or stalls beyond callbackTimeoutArbBlocks,
    ///         reconciles actual HyperCore execution directly via EL1Read position delta.
    function reconcileStuckIntentViaEL1Read(uint256 mandateId) external {
        Mandate storage m = mandates[mandateId];
        if (m.status != MandateStatus.IN_FLIGHT) revert MandateNotInFlight(mandateId);

        uint256 arbBlock = _arbBlockNumber();
        uint256 unlockBlock = m.inFlightSinceArbBlock + m.callbackTimeoutArbBlocks;
        if (arbBlock < unlockBlock) revert CallbackTimeoutNotReached(arbBlock, unlockBlock);

        bytes32 intentId = m.activeIntentId;
        IntentRecord storage rec = intents[intentId];
        rec.processed = true;

        IEL1Read.UserPosition memory pos = IEL1Read(el1Read).getUserPosition(m.trader, m.assetId);
        IEL1Read.OrderBookSnapshot memory snap = IEL1Read(el1Read).getOrderBook(m.assetId);

        int256 delta = pos.sziE8 - m.lastKnownPositionSziE8;
        uint256 inferredFillE8 = 0;
        if (m.isBuy && delta > 0) {
            inferredFillE8 = uint256(delta);
        } else if (!m.isBuy && delta < 0) {
            inferredFillE8 = uint256(-delta);
        }
        if (inferredFillE8 > rec.requestedSizeE8) {
            inferredFillE8 = rec.requestedSizeE8;
        }

        uint256 refPriceE8 = snap.markPriceE8 > 0 ? snap.markPriceE8 : rec.limitPriceE8;
        if (inferredFillE8 > 0) {
            m.executedSizeE8 += inferredFillE8;
            m.executedNotionalUsdE8 += (inferredFillE8 * refPriceE8) / 1e8;
            m.slicesFilled++;
            m.lastKnownPositionSziE8 = pos.sziE8;
        }

        m.status = MandateStatus.ACTIVE;
        m.activeIntentId = bytes32(0);
        m.activeIntentSizeE8 = 0;

        emit IntentSelfHealedViaEL1Read(mandateId, intentId, inferredFillE8, refPriceE8, pos.hcBlockNumber);
    }

    /// @notice Reveals the committed parent order size once filled and produces an immutable on-chain TCA report.
    function revealAndCompleteMandate(
        uint256 mandateId,
        uint256 totalSizeE8,
        bytes32 salt,
        bytes32 scheduleSeed
    ) external returns (TcaReport memory report) {
        Mandate storage m = mandates[mandateId];
        if (m.status != MandateStatus.ACTIVE) revert MandateNotActive(mandateId, m.status);

        bytes32 computed = keccak256(abi.encode(totalSizeE8, salt, scheduleSeed));
        if (computed != m.sizeCommitment) revert CommitmentMismatch(m.sizeCommitment, computed);
        if (totalSizeE8 > m.maxCumulativeSizeE8) revert RevealedSizeExceedsCap(totalSizeE8, m.maxCumulativeSizeE8);
        if (m.executedSizeE8 < totalSizeE8) revert IncompleteExecutionForFullReveal(m.executedSizeE8, totalSizeE8);

        m.status = MandateStatus.COMPLETED;
        m.revealedTotalSizeE8 = totalSizeE8;
        m.naiveSweepBenchmarkVwapE8 = _simulateArrivalMarketSweep(mandateId, totalSizeE8, m.isBuy);

        report = getTcaReport(mandateId);

        emit MandateRevealedAndCompleted(
            mandateId,
            totalSizeE8,
            report.achievedVwapE8,
            report.naiveSweepVwapE8,
            report.implementationShortfallBps,
            report.slippageSavedVsSweepBps
        );
    }

    /// @notice Trader can cancel their active mandate at any moment. Custody never left their HyperCore account.
    function cancelMandate(uint256 mandateId) external {
        Mandate storage m = mandates[mandateId];
        if (msg.sender != m.trader) revert UnauthorizedTrader(msg.sender, m.trader);
        if (m.status != MandateStatus.ACTIVE) revert MandateNotActive(mandateId, m.status);
        m.status = MandateStatus.CANCELLED;
        emit MandateCancelled(mandateId, m.executedSizeE8);
    }

    function getDepthRing(uint256 mandateId) external view returns (DepthSample[3] memory) {
        return _depthRings[mandateId];
    }

    function getArrivalBookSide(uint256 mandateId) external view returns (IEL1Read.Level[5] memory) {
        return _arrivalBookSide[mandateId];
    }

    function getTcaReport(uint256 mandateId) public view returns (TcaReport memory report) {
        Mandate storage m = mandates[mandateId];
        uint256 achievedVwapE8 = m.executedSizeE8 > 0 ? (m.executedNotionalUsdE8 * 1e8) / m.executedSizeE8 : 0;
        uint256 benchmarkTargetSizeE8 = m.revealedTotalSizeE8 > 0 ? m.revealedTotalSizeE8 : m.executedSizeE8;
        uint256 sweepVwapE8 = m.naiveSweepBenchmarkVwapE8 > 0
            ? m.naiveSweepBenchmarkVwapE8
            : (benchmarkTargetSizeE8 > 0 ? _simulateArrivalMarketSweep(mandateId, benchmarkTargetSizeE8, m.isBuy) : 0);

        int32 shortfallBps = 0;
        int32 savedBps = 0;
        if (achievedVwapE8 > 0 && m.arrivalMidE8 > 0) {
            if (m.isBuy) {
                shortfallBps = int32((int256(achievedVwapE8) - int256(m.arrivalMidE8)) * 10_000 / int256(m.arrivalMidE8));
                savedBps = int32((int256(sweepVwapE8) - int256(achievedVwapE8)) * 10_000 / int256(m.arrivalMidE8));
            } else {
                shortfallBps = int32((int256(m.arrivalMidE8) - int256(achievedVwapE8)) * 10_000 / int256(m.arrivalMidE8));
                savedBps = int32((int256(achievedVwapE8) - int256(sweepVwapE8)) * 10_000 / int256(m.arrivalMidE8));
            }
        }

        report = TcaReport({
            arrivalMidE8: m.arrivalMidE8,
            achievedVwapE8: achievedVwapE8,
            naiveSweepVwapE8: sweepVwapE8,
            executedSizeE8: m.executedSizeE8,
            revealedTotalSizeE8: m.revealedTotalSizeE8,
            implementationShortfallBps: shortfallBps,
            slippageSavedVsSweepBps: savedBps,
            slicesFilled: m.slicesFilled,
            slicesPaused: m.slicesPaused
        });
    }

    function computeCommitment(
        uint256 totalSizeE8,
        bytes32 salt,
        bytes32 scheduleSeed
    ) external pure returns (bytes32) {
        return keccak256(abi.encode(totalSizeE8, salt, scheduleSeed));
    }

    function _recordDepthSample(
        uint256 mandateId,
        uint256 arbBlock,
        uint64 hcBlock,
        uint256 liveDepthE8
    ) internal returns (uint256 persistedMinE8) {
        DepthSample[3] storage ring = _depthRings[mandateId];
        uint8 cursor = _depthRingCursor[mandateId];
        uint8 prevSlot = (cursor + 2) % 3;

        // Only advance ring slot when Elysium arbBlockNumber advances, preventing single-block wash updates
        if (ring[prevSlot].arbBlock == arbBlock && arbBlock != 0) {
            if (liveDepthE8 < ring[prevSlot].executableDepthE8) {
                ring[prevSlot].executableDepthE8 = liveDepthE8;
            }
        } else {
            ring[cursor] = DepthSample({arbBlock: arbBlock, executableDepthE8: liveDepthE8});
            _depthRingCursor[mandateId] = (cursor + 1) % 3;
        }

        persistedMinE8 = liveDepthE8;
        for (uint256 i = 0; i < 3; i++) {
            if (ring[i].arbBlock > 0 && ring[i].executableDepthE8 < persistedMinE8) {
                persistedMinE8 = ring[i].executableDepthE8;
            }
        }

        emit DepthSampleRecorded(mandateId, arbBlock, hcBlock, liveDepthE8, persistedMinE8);
    }

    function _worstAllowedPrice(uint256 arrivalMidE8, uint32 maxSlippageBps, bool isBuy) internal pure returns (uint256) {
        if (isBuy) {
            return (arrivalMidE8 * (10_000 + uint256(maxSlippageBps))) / 10_000;
        }
        return (arrivalMidE8 * (10_000 - uint256(maxSlippageBps))) / 10_000;
    }

    function _executableDepthWithinLimit(
        IEL1Read.OrderBookSnapshot memory snap,
        bool isBuy,
        uint256 worstPriceE8
    ) internal pure returns (uint256 totalDepthE8) {
        for (uint256 i = 0; i < 5; i++) {
            IEL1Read.Level memory lvl = isBuy ? snap.asks[i] : snap.bids[i];
            if (lvl.priceE8 == 0 || lvl.sizeE8 == 0) continue;
            if (isBuy && lvl.priceE8 <= worstPriceE8) {
                totalDepthE8 += lvl.sizeE8;
            } else if (!isBuy && lvl.priceE8 >= worstPriceE8) {
                totalDepthE8 += lvl.sizeE8;
            }
        }
    }

    function _deriveMarginalLimitPrice(
        IEL1Read.OrderBookSnapshot memory snap,
        bool isBuy,
        uint256 targetSizeE8,
        uint256 worstPriceE8
    ) internal pure returns (uint256 limitPriceE8) {
        uint256 remaining = targetSizeE8;
        limitPriceE8 = isBuy ? snap.asks[0].priceE8 : snap.bids[0].priceE8;

        for (uint256 i = 0; i < 5; i++) {
            IEL1Read.Level memory lvl = isBuy ? snap.asks[i] : snap.bids[i];
            if (lvl.priceE8 == 0 || lvl.sizeE8 == 0) break;
            if (isBuy && lvl.priceE8 > worstPriceE8) break;
            if (!isBuy && lvl.priceE8 < worstPriceE8) break;

            limitPriceE8 = lvl.priceE8;
            if (lvl.sizeE8 >= remaining) {
                remaining = 0;
                break;
            }
            remaining -= lvl.sizeE8;
        }

        if (isBuy && limitPriceE8 > worstPriceE8) limitPriceE8 = worstPriceE8;
        if (!isBuy && limitPriceE8 < worstPriceE8) limitPriceE8 = worstPriceE8;
    }

    function _simulateArrivalMarketSweep(
        uint256 mandateId,
        uint256 totalSizeE8,
        bool isBuy
    ) internal view returns (uint256 sweepVwapE8) {
        if (totalSizeE8 == 0) return 0;
        IEL1Read.Level[5] storage ladder = _arrivalBookSide[mandateId];
        uint256 remaining = totalSizeE8;
        uint256 notionalE8 = 0;
        uint256 lastPriceE8 = mandates[mandateId].arrivalMidE8;
        uint256 totalTop5DepthE8 = 0;

        for (uint256 i = 0; i < 5; i++) {
            uint256 px = ladder[i].priceE8;
            uint256 sz = ladder[i].sizeE8;
            if (px == 0 || sz == 0) continue;
            lastPriceE8 = px;
            totalTop5DepthE8 += sz;
            uint256 take = remaining > sz ? sz : remaining;
            notionalE8 += (take * px) / 1e8;
            remaining -= take;
            if (remaining == 0) break;
        }

        // If total parent order exceeds top-5 arrival visible liquidity, model tail book walk beyond level 5
        if (remaining > 0) {
            uint256 refDepth = totalTop5DepthE8 > 0 ? totalTop5DepthE8 : remaining;
            uint256 tailImpactBps = 25 + uint256((remaining * 35) / refDepth);
            if (tailImpactBps > 1500) tailImpactBps = 1500;
            uint256 tailPriceE8 = isBuy
                ? (lastPriceE8 * (10_000 + tailImpactBps)) / 10_000
                : (lastPriceE8 * (10_000 - tailImpactBps)) / 10_000;
            notionalE8 += (remaining * tailPriceE8) / 1e8;
        }

        sweepVwapE8 = (notionalE8 * 1e8) / totalSizeE8;
    }

    function _arbBlockNumber() internal view returns (uint256) {
        (bool ok, bytes memory ret) = ARB_SYS.staticcall(abi.encodeWithSelector(IArbSys.arbBlockNumber.selector));
        if (ok && ret.length >= 32) {
            return abi.decode(ret, (uint256));
        }
        return block.number;
    }
}
