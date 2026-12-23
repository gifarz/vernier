// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "../interfaces/IVernierExecutionAdapter.sol";
import "../interfaces/IElysiumCoreWriter.sol";

/// @title CoreWriterExecutionAdapter
/// @notice Forwarder adapter wrapping ElysiumCoreWriter and relaying callbacks cleanly to VernierEngine.
/// @dev Allows swapping to the official Elysium CoreWriter ABI/address without redeploying VernierEngine's
///      mandate state, commit-reveal logic, or TCA verification math.
contract CoreWriterExecutionAdapter is IVernierExecutionAdapter, IElysiumCoreCallback {
    address public immutable coreWriterTarget;
    address public owner;
    address public engine;

    error ZeroAddress();
    error UnauthorizedOwner();
    error UnauthorizedCoreWriter();

    constructor(address coreWriterTarget_) {
        if (coreWriterTarget_ == address(0)) revert ZeroAddress();
        coreWriterTarget = coreWriterTarget_;
        owner = msg.sender;
    }

    function setEngine(address engine_) external {
        if (msg.sender != owner) revert UnauthorizedOwner();
        if (engine_ == address(0)) revert ZeroAddress();
        engine = engine_;
    }

    function isAgentAuthorized(address trader, address tradeAgent) external view override returns (bool) {
        return IElysiumCoreWriter(coreWriterTarget).isAgentAuthorized(trader, tradeAgent);
    }

    function submitOrderIntent(IElysiumCoreWriter.OrderIntent calldata intent) external override returns (bytes32 intentId) {
        return IElysiumCoreWriter(coreWriterTarget).submitOrderIntent(intent);
    }

    function cancelOrderIntent(bytes32 intentId, address trader, uint32 assetId) external override returns (bool) {
        return IElysiumCoreWriter(coreWriterTarget).cancelOrderIntent(intentId, trader, assetId);
    }

    function onCoreWriterCallback(
        bytes32 intentId,
        uint256 clientNonce,
        IElysiumCoreWriter.FillStatus status,
        uint256 filledSizeE8,
        uint256 avgFillPriceE8,
        uint64 hcBlockNumber
    ) external override {
        if (msg.sender != coreWriterTarget) revert UnauthorizedCoreWriter();
        if (engine == address(0)) revert ZeroAddress();
        IElysiumCoreCallback(engine).onCoreWriterCallback(
            intentId,
            clientNonce,
            status,
            filledSizeE8,
            avgFillPriceE8,
            hcBlockNumber
        );
    }

    function adapterKind() external pure override returns (string memory) {
        return "CoreWriterExecutionAdapter-v1";
    }
}
