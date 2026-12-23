// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title IElysiumCoreWriter
/// @notice Elysium predeploy lane emitting non-custodial trade intents executed on the user's HyperCore
///         account via a HyperCore trade-only API agent (can place/cancel orders, never withdraw funds).
interface IElysiumCoreWriter {
    enum TimeInForce {
        IOC,
        ALO,
        GTC
    }

    enum FillStatus {
        FILLED,
        PARTIAL,
        EXPIRED_IOC,
        REJECTED
    }

    struct OrderIntent {
        address trader;
        address tradeAgent;
        uint32 assetId;
        bool isBuy;
        uint256 sizeE8;
        uint256 limitPriceE8;
        TimeInForce tif;
        bool reduceOnly;
        uint256 clientNonce;
    }

    function isAgentAuthorized(address trader, address tradeAgent) external view returns (bool);
    function submitOrderIntent(OrderIntent calldata intent) external returns (bytes32 intentId);
    function cancelOrderIntent(bytes32 intentId, address trader, uint32 assetId) external returns (bool);
}

interface IElysiumCoreCallback {
    function onCoreWriterCallback(
        bytes32 intentId,
        uint256 clientNonce,
        IElysiumCoreWriter.FillStatus status,
        uint256 filledSizeE8,
        uint256 avgFillPriceE8,
        uint64 hcBlockNumber
    ) external;
}
