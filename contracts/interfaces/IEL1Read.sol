// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title IEL1Read
/// @notice Elysium native precompile interface exposing sequencer-attested HyperCore market and account state.
/// @dev All prices and sizes use 1e8 fixed-point precision. Every snapshot carries HyperCore block height
///      and millisecond timestamp so callers can enforce strict monotonic freshness bounds.
interface IEL1Read {
    struct Level {
        uint256 priceE8;
        uint256 sizeE8;
    }

    struct OrderBookSnapshot {
        uint32 assetId;
        uint256 midPriceE8;
        uint256 markPriceE8;
        uint32 spreadBps;
        uint64 hcBlockNumber;
        uint64 hcTimestampMs;
        Level[5] bids;
        Level[5] asks;
    }

    struct UserPosition {
        int256 sziE8;
        uint256 entryPriceE8;
        uint256 accountValueUsdE8;
        uint256 marginUsedUsdE8;
        uint64 hcBlockNumber;
        uint64 hcTimestampMs;
    }

    function getOrderBook(uint32 assetId) external view returns (OrderBookSnapshot memory);
    function getUserPosition(address trader, uint32 assetId) external view returns (UserPosition memory);
}
