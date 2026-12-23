// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title VernierRegimeVerifier
/// @notice On-chain EIP-712 cryptographic verifier for CoinGecko cross-venue liquidity and price-dislocation
///         regime attestations. Fuses external CEX+DEX market structure with Elysium EL1Read snapshots.
contract VernierRegimeVerifier {
    error UnauthorizedOwner();
    error ZeroAddressSigner();
    error InvalidSignatureLength();
    error InvalidSignatureS();
    error InvalidSignatureV();
    error InvalidRegimeSigner(address recovered, address expected);

    struct RegimeAttestation {
        uint32 assetId;
        uint256 globalVwapE8;
        uint256 globalVolume24hUsdE8;
        uint32 realizedVolBps;
        uint32 crossVenueSpreadBps;
        uint32 recommendedSliceFactorBps;
        uint64 attestedAtMs;
        uint64 validUntilMs;
    }

    struct RegimeDecision {
        bool isFresh;
        bool shouldPauseDislocation;
        uint32 unfavorableDislocationBps;
        uint32 effectiveSliceFactorBps;
    }

    bytes32 public constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    bytes32 public constant REGIME_TYPEHASH = keccak256(
        "RegimeAttestation(uint32 assetId,uint256 globalVwapE8,uint256 globalVolume24hUsdE8,uint32 realizedVolBps,uint32 crossVenueSpreadBps,uint32 recommendedSliceFactorBps,uint64 attestedAtMs,uint64 validUntilMs)"
    );

    uint256 private constant SECP256K1N_HALF =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    bytes32 private immutable _nameHash;
    bytes32 private immutable _versionHash;

    address public owner;
    address public authorizedSigner;

    event SignerUpdated(address indexed previousSigner, address indexed newSigner);

    constructor(address initialSigner) {
        if (initialSigner == address(0)) revert ZeroAddressSigner();
        owner = msg.sender;
        authorizedSigner = initialSigner;
        _nameHash = keccak256(bytes("VernierRegimeOracle"));
        _versionHash = keccak256(bytes("1"));
    }

    function setAuthorizedSigner(address newSigner) external {
        if (msg.sender != owner) revert UnauthorizedOwner();
        if (newSigner == address(0)) revert ZeroAddressSigner();
        address prev = authorizedSigner;
        authorizedSigner = newSigner;
        emit SignerUpdated(prev, newSigner);
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(EIP712_DOMAIN_TYPEHASH, _nameHash, _versionHash, block.chainid, address(this))
        );
    }

    function hashAttestation(RegimeAttestation calldata a) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                REGIME_TYPEHASH,
                a.assetId,
                a.globalVwapE8,
                a.globalVolume24hUsdE8,
                a.realizedVolBps,
                a.crossVenueSpreadBps,
                a.recommendedSliceFactorBps,
                a.attestedAtMs,
                a.validUntilMs
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    function verifyAndEvaluate(
        RegimeAttestation calldata a,
        bytes calldata signature,
        uint32 expectedAssetId,
        bool isBuy,
        uint256 el1MidPriceE8,
        uint32 maxDislocationBps,
        uint64 referenceTimestampMs
    ) external view returns (RegimeDecision memory decision) {
        address recovered = _recover(hashAttestation(a), signature);
        if (recovered != authorizedSigner) {
            revert InvalidRegimeSigner(recovered, authorizedSigner);
        }

        if (
            a.assetId != expectedAssetId ||
            a.globalVwapE8 == 0 ||
            referenceTimestampMs > a.validUntilMs ||
            a.attestedAtMs > referenceTimestampMs + 10_000
        ) {
            decision.isFresh = false;
            return decision;
        }

        decision.isFresh = true;

        // Compute directional unfavorable dislocation between local HyperCore mid and global CoinGecko VWAP
        uint256 unfavorableDiff = 0;
        if (isBuy && el1MidPriceE8 > a.globalVwapE8) {
            unfavorableDiff = ((el1MidPriceE8 - a.globalVwapE8) * 10_000) / a.globalVwapE8;
        } else if (!isBuy && el1MidPriceE8 < a.globalVwapE8) {
            unfavorableDiff = ((a.globalVwapE8 - el1MidPriceE8) * 10_000) / a.globalVwapE8;
        }

        decision.unfavorableDislocationBps = unfavorableDiff > type(uint32).max
            ? type(uint32).max
            : uint32(unfavorableDiff);

        if (decision.unfavorableDislocationBps > maxDislocationBps) {
            decision.shouldPauseDislocation = true;
        }

        // Dynamic participation factor clamped between 15% (1500 bps) and 100% (10000 bps)
        uint32 factor = a.recommendedSliceFactorBps;
        if (a.realizedVolBps > 800 && factor > 5000) {
            // High realized volatility (>8% window): cap slice factor at 50%
            factor = 5000;
        }
        if (factor < 1500) factor = 1500;
        if (factor > 10_000) factor = 10_000;
        decision.effectiveSliceFactorBps = factor;
    }

    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) revert InvalidSignatureLength();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        if (v != 27 && v != 28) revert InvalidSignatureV();
        if (uint256(s) > SECP256K1N_HALF) revert InvalidSignatureS();

        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert InvalidSignatureV();
        return signer;
    }
}
