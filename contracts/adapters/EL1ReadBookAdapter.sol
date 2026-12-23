// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "../interfaces/IVernierBookAdapter.sol";
import "../interfaces/IEL1Read.sol";

/// @title EL1ReadBookAdapter
/// @notice Forwarder adapter wrapping any EL1Read-compatible contract/precompile address.
/// @dev Keep VernierEngine immutable against evolving ArbOS precompile specs by replacing only this
///      adapter once Kinetiq finalizes the official EL1Read ABI across 0x800..0x8xx.
contract EL1ReadBookAdapter is IVernierBookAdapter {
    address public immutable target;

    error ZeroTarget();

    constructor(address target_) {
        if (target_ == address(0)) revert ZeroTarget();
        target = target_;
    }

    function getOrderBook(uint32 assetId) external view override returns (IEL1Read.OrderBookSnapshot memory) {
        return IEL1Read(target).getOrderBook(assetId);
    }

    function getUserPosition(address trader, uint32 assetId) external view override returns (IEL1Read.UserPosition memory) {
        return IEL1Read(target).getUserPosition(trader, assetId);
    }

    function adapterKind() external pure override returns (string memory) {
        return "EL1ReadBookAdapter-v1";
    }
}
