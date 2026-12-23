// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "./IEL1Read.sol";

/// @title IVernierBookAdapter
/// @notice Pluggable read adapter isolating VernierEngine from evolving Elysium EL1Read precompile
///         addresses and ABIs. Swap only the adapter implementation once Kinetiq publishes the final
///         ArbOS upgrade layout across 0x800..0x8xx.
interface IVernierBookAdapter {
    function getOrderBook(uint32 assetId) external view returns (IEL1Read.OrderBookSnapshot memory);
    function getUserPosition(address trader, uint32 assetId) external view returns (IEL1Read.UserPosition memory);
    function adapterKind() external pure returns (string memory);
}
