// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "../interfaces/IElysiumCoreWriter.sol";
import "./MockEL1Read.sol";

/// @title MockElysiumCoreWriter
/// @notice Placed at predeploy address 0x0000000000000000000000000000000000000801 in local devnet/tests.
///         Emulates Elysium's non-custodial keeper write lane and asynchronous HyperCore fill callbacks.
contract MockElysiumCoreWriter is IElysiumCoreWriter {
    struct StoredIntent {
        address callerContract;
        OrderIntent intent;
        bool settled;
    }

    mapping(address => mapping(address => bool)) private _authorizedAgents;
    mapping(bytes32 => StoredIntent) public storedIntents;
    uint256 public totalIntentsEmitted;

    event OrderIntentQueued(
        bytes32 indexed intentId,
        address indexed callerContract,
        address indexed trader,
        uint32 assetId,
        bool isBuy,
        uint256 sizeE8,
        uint256 limitPriceE8,
        uint256 clientNonce
    );

    function authorizeTradeAgent(address trader, address tradeAgent, bool allowed) external {
        _authorizedAgents[trader][tradeAgent] = allowed;
    }

    function isAgentAuthorized(address trader, address tradeAgent) external view override returns (bool) {
        return _authorizedAgents[trader][tradeAgent];
    }

    function submitOrderIntent(OrderIntent calldata intent) external override returns (bytes32 intentId) {
        require(_authorizedAgents[intent.trader][intent.tradeAgent], "Agent not authorized on HyperCore");
        totalIntentsEmitted++;
        intentId = keccak256(
            abi.encode(msg.sender, intent.trader, intent.assetId, intent.clientNonce, totalIntentsEmitted)
        );
        storedIntents[intentId] = StoredIntent({
            callerContract: msg.sender,
            intent: intent,
            settled: false
        });

        emit OrderIntentQueued(
            intentId,
            msg.sender,
            intent.trader,
            intent.assetId,
            intent.isBuy,
            intent.sizeE8,
            intent.limitPriceE8,
            intent.clientNonce
        );
    }

    function cancelOrderIntent(bytes32 intentId, address, uint32) external override returns (bool) {
        storedIntents[intentId].settled = true;
        return true;
    }

    /// @notice Keeper settlement simulator: matches the IOC intent against current MockEL1Read book levels
    ///         and dispatches the asynchronous callback into VernierEngine.
    function settleIntentAgainstBook(
        bytes32 intentId,
        address el1ReadAddr
    ) external returns (uint256 filledSizeE8, uint256 avgFillPriceE8) {
        StoredIntent storage st = storedIntents[intentId];
        require(st.callerContract != address(0), "Unknown intent");
        st.settled = true;

        IEL1Read.OrderBookSnapshot memory snap = MockEL1Read(el1ReadAddr).getOrderBook(st.intent.assetId);
        uint256 remaining = st.intent.sizeE8;
        uint256 notionalE8 = 0;

        for (uint256 i = 0; i < 5; i++) {
            IEL1Read.Level memory lvl = st.intent.isBuy ? snap.asks[i] : snap.bids[i];
            if (lvl.priceE8 == 0 || lvl.sizeE8 == 0) continue;
            if (st.intent.isBuy && lvl.priceE8 > st.intent.limitPriceE8) break;
            if (!st.intent.isBuy && lvl.priceE8 < st.intent.limitPriceE8) break;

            uint256 take = remaining > lvl.sizeE8 ? lvl.sizeE8 : remaining;
            notionalE8 += (take * lvl.priceE8) / 1e8;
            filledSizeE8 += take;
            remaining -= take;
            if (remaining == 0) break;
        }

        FillStatus status;
        if (filledSizeE8 == 0) {
            status = FillStatus.EXPIRED_IOC;
        } else if (filledSizeE8 < st.intent.sizeE8) {
            status = FillStatus.PARTIAL;
            avgFillPriceE8 = (notionalE8 * 1e8) / filledSizeE8;
        } else {
            status = FillStatus.FILLED;
            avgFillPriceE8 = (notionalE8 * 1e8) / filledSizeE8;
        }

        if (filledSizeE8 > 0) {
            int256 signedDelta = st.intent.isBuy ? int256(filledSizeE8) : -int256(filledSizeE8);
            MockEL1Read(el1ReadAddr).adjustPositionDelta(
                st.intent.trader,
                st.intent.assetId,
                signedDelta,
                avgFillPriceE8,
                snap.hcBlockNumber + 1,
                snap.hcTimestampMs + 120
            );
        }

        IElysiumCoreCallback(st.callerContract).onCoreWriterCallback(
            intentId,
            st.intent.clientNonce,
            status,
            filledSizeE8,
            avgFillPriceE8,
            snap.hcBlockNumber + 1
        );
    }

    /// @notice Explicit callback trigger for testing duplicate replays, partial fills, or rejected intents.
    function triggerCustomCallback(
        bytes32 intentId,
        FillStatus status,
        uint256 filledSizeE8,
        uint256 avgFillPriceE8,
        uint64 hcBlockNumber
    ) external {
        StoredIntent storage st = storedIntents[intentId];
        require(st.callerContract != address(0), "Unknown intent");
        IElysiumCoreCallback(st.callerContract).onCoreWriterCallback(
            intentId,
            st.intent.clientNonce,
            status,
            filledSizeE8,
            avgFillPriceE8,
            hcBlockNumber
        );
    }
}
