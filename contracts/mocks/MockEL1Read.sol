// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "../interfaces/IEL1Read.sol";

/// @title MockEL1Read
/// @notice Placed at system precompile address 0x0000000000000000000000000000000000000800 in local devnet/tests.
///         Ingests live HyperCore L2 order book snapshots so VernierEngine executes real EVM bytecode against
///         real HyperCore market depth and simulated adversarial anomalies.
contract MockEL1Read is IEL1Read {
    mapping(uint32 => OrderBookSnapshot) private _books;
    mapping(address => mapping(uint32 => UserPosition)) private _positions;

    function setOrderBook(OrderBookSnapshot calldata snap) external {
        _books[snap.assetId] = snap;
    }

    function setUserPosition(address trader, uint32 assetId, UserPosition calldata pos) external {
        _positions[trader][assetId] = pos;
    }

    function adjustPositionDelta(address trader, uint32 assetId, int256 deltaSziE8, uint256 fillPriceE8, uint64 hcBlock, uint64 hcTimeMs) external {
        UserPosition storage p = _positions[trader][assetId];
        p.sziE8 += deltaSziE8;
        p.entryPriceE8 = fillPriceE8;
        if (p.accountValueUsdE8 == 0) {
            p.accountValueUsdE8 = 100_000 * 1e8;
        }
        p.hcBlockNumber = hcBlock;
        p.hcTimestampMs = hcTimeMs;
    }

    function getOrderBook(uint32 assetId) external view override returns (OrderBookSnapshot memory) {
        return _books[assetId];
    }

    function getUserPosition(address trader, uint32 assetId) external view override returns (UserPosition memory) {
        return _positions[trader][assetId];
    }
}
