// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title IArbSys
/// @notice Arbitrum Nitro / ArbOS system precompile at 0x0000000000000000000000000000000000000064.
/// @dev On Elysium (100 ms Orbit blocks), multiple L2 blocks share the same 1-second EVM block.timestamp.
///      Sub-second cadence and anti-spoofing persistence checks MUST key off arbBlockNumber().
interface IArbSys {
    function arbBlockNumber() external view returns (uint256);
    function arbChainID() external view returns (uint256);
}
