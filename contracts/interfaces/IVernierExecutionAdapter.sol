// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "./IElysiumCoreWriter.sol";

/// @title IVernierExecutionAdapter
/// @notice Pluggable write adapter isolating VernierEngine from evolving ElysiumCoreWriter predeploy
///         addresses and ABIs. Enforces that only the configured adapter may relay async fill callbacks.
interface IVernierExecutionAdapter {
    function isAgentAuthorized(address trader, address tradeAgent) external view returns (bool);
    function submitOrderIntent(IElysiumCoreWriter.OrderIntent calldata intent) external returns (bytes32 intentId);
    function cancelOrderIntent(bytes32 intentId, address trader, uint32 assetId) external returns (bool);
    function adapterKind() external pure returns (string memory);
}
