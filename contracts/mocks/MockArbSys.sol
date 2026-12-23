// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "../interfaces/IArbSys.sol";

/// @title MockArbSys
/// @notice Placed directly at 0x0000000000000000000000000000000000000064 in local EVM devnet and tests
///         to faithfully emulate Arbitrum Orbit 100 ms L2 block progression on Elysium.
contract MockArbSys is IArbSys {
    uint256 private _arbBlock = 10_000_000;
    uint256 private _chainId = 99801;

    function setArbState(uint256 newBlock, uint256 newChainId) external {
        _arbBlock = newBlock;
        _chainId = newChainId;
    }

    function advanceArbBlocks(uint256 delta) external returns (uint256) {
        _arbBlock += delta;
        return _arbBlock;
    }

    function arbBlockNumber() external view override returns (uint256) {
        return _arbBlock;
    }

    function arbChainID() external view override returns (uint256) {
        return _chainId;
    }
}
