// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/types/BeforeSwapDelta.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {Mandate, VaultState, VaultStatus} from "./types/Mandate.sol";

/// @title MandateHook
/// @notice Uniswap v4 hook enforcing curator mandates and providing TWAP observations.
/// @dev Target Hook Flags: afterInitialize (1<<12), beforeAddLiquidity (1<<11),
///      beforeRemoveLiquidity (1<<9), beforeSwap (1<<7) => 0x1A80.
contract MandateHook is IHooks {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    // Custom errors
    error NotPoolManager();
    error NotFactoryOrVault();
    error NotFactory();
    error HookAddressNotValid(address hook);
    error ZeroAddress();
    error VaultAlreadyRegistered();
    error VaultNotRegistered();
    error VaultInWindDown();
    error RangeWidthOutOfMandate(int24 width, int24 minWidth, int24 maxWidth);
    error RebalanceLimitExceeded(uint16 count, uint16 maxAllowed);
    error InvalidMandateParameters();
    error InvalidVaultStatus();

    // Events
    event VaultRegistered(address indexed vault, PoolId indexed poolId, Mandate mandate);
    event VaultWindDown(address indexed vault);
    event ObservationRecorded(PoolId indexed poolId, uint32 timestamp, int24 tick, int56 tickCumulative);
    event MandateCheckPassed(address indexed vault, int24 width, uint16 rebalanceCount);

    struct Observation {
        uint32 blockTimestamp;
        int56 tickCumulative;
        bool initialized;
    }

    uint16 internal constant CARDINALITY = 64;

    uint160 internal constant TARGET_FLAGS =
        uint160(
            Hooks.AFTER_INITIALIZE_FLAG |
            Hooks.BEFORE_ADD_LIQUIDITY_FLAG |
            Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG |
            Hooks.BEFORE_SWAP_FLAG
        );

    IPoolManager public immutable poolManager;
    address public factory;

    // Vault registries
    mapping(address => Mandate) public vaultMandates;
    mapping(address => PoolKey) public vaultPoolKeys;
    mapping(address => VaultState) public vaultStates;

    // TWAP Oracle ring buffer per pool
    mapping(PoolId => Observation[CARDINALITY]) public observations;
    mapping(PoolId => uint16) public observationIndex;
    mapping(PoolId => uint16) public observationCardinality;

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    constructor(IPoolManager _poolManager, address _factory) {
        poolManager = _poolManager;
        factory = _factory;
        if (uint160(address(this)) & Hooks.ALL_HOOK_MASK != TARGET_FLAGS) {
            revert HookAddressNotValid(address(this));
        }
    }

    function getMandate(address vault) external view returns (Mandate memory) {
        return vaultMandates[vault];
    }

    function setFactory(address _factory) external {
        if (factory != address(0) && msg.sender != factory) revert NotFactory();
        if (_factory == address(0)) revert ZeroAddress();
        factory = _factory;
    }

    // --- Registry Methods ---

    function registerVault(
        PoolKey calldata key,
        address vault,
        Mandate calldata mandate
    ) external {
        if (msg.sender != factory) revert NotFactory();
        if (vault == address(0)) revert ZeroAddress();
        if (vaultStates[vault].status != VaultStatus.Inactive) revert VaultAlreadyRegistered();

        // Validate Mandate guardrails
        if (mandate.minRangeWidthTicks <= 0) revert InvalidMandateParameters();
        if (mandate.maxRangeWidthTicks < mandate.minRangeWidthTicks) revert InvalidMandateParameters();
        if (mandate.maxPositions == 0 || mandate.maxPositions > 3) revert InvalidMandateParameters();
        if (mandate.maxRebalancesPerEpoch == 0) revert InvalidMandateParameters();
        if (mandate.perfFeeBps > 2000) revert InvalidMandateParameters();
        if (mandate.epochLength < 60) revert InvalidMandateParameters();
        if (mandate.twapWindow < 60) revert InvalidMandateParameters();
        if (mandate.maxDrawdownBps < 100 || mandate.maxDrawdownBps > 5000) revert InvalidMandateParameters();
        if (mandate.slashBps == 0 || mandate.slashBps > 10000) revert InvalidMandateParameters();
        if (mandate.minBondRatioBps < 100) revert InvalidMandateParameters();

        vaultMandates[vault] = mandate;
        vaultPoolKeys[vault] = key;
        vaultStates[vault] = VaultState({
            status: VaultStatus.Active,
            epochStart: uint32(block.timestamp),
            rebalancesThisEpoch: 0
        });

        emit VaultRegistered(vault, key.toId(), mandate);
    }

    function setWindDown(address vault) external {
        if (msg.sender != factory && msg.sender != vault) revert NotFactoryOrVault();
        if (vaultStates[vault].status != VaultStatus.Active) revert InvalidVaultStatus();

        vaultStates[vault].status = VaultStatus.WindDown;
        emit VaultWindDown(vault);
    }

    // --- Hook Callbacks ---

    function afterInitialize(
        address,
        PoolKey calldata key,
        uint160,
        int24 tick
    ) external override onlyPoolManager returns (bytes4) {
        PoolId poolId = key.toId();
        observations[poolId][0] = Observation({
            blockTimestamp: uint32(block.timestamp),
            tickCumulative: 0,
            initialized: true
        });
        observationIndex[poolId] = 0;
        observationCardinality[poolId] = 1;

        emit ObservationRecorded(poolId, uint32(block.timestamp), tick, 0);
        return IHooks.afterInitialize.selector;
    }

    function beforeAddLiquidity(
        address sender,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata params,
        bytes calldata
    ) external override onlyPoolManager returns (bytes4) {
        VaultState storage state = vaultStates[sender];

        // Non-vault LPs pass through unaffected
        if (state.status == VaultStatus.Inactive) {
            return IHooks.beforeAddLiquidity.selector;
        }

        // Vault is in wind-down: reject all add-liquidity
        if (state.status == VaultStatus.WindDown) {
            revert VaultInWindDown();
        }

        // Vault is Active: enforce mandate
        Mandate memory mandate = vaultMandates[sender];
        int24 width = params.tickUpper - params.tickLower;
        if (width < mandate.minRangeWidthTicks || width > mandate.maxRangeWidthTicks) {
            revert RangeWidthOutOfMandate(width, mandate.minRangeWidthTicks, mandate.maxRangeWidthTicks);
        }

        // Epoch and rebalance count check
        if (block.timestamp >= state.epochStart + mandate.epochLength) {
            state.epochStart = uint32(block.timestamp);
            state.rebalancesThisEpoch = 1;
        } else {
            if (state.rebalancesThisEpoch >= mandate.maxRebalancesPerEpoch) {
                revert RebalanceLimitExceeded(state.rebalancesThisEpoch, mandate.maxRebalancesPerEpoch);
            }
            state.rebalancesThisEpoch += 1;
        }

        emit MandateCheckPassed(sender, width, state.rebalancesThisEpoch);
        return IHooks.beforeAddLiquidity.selector;
    }

    function beforeRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        bytes calldata
    ) external pure override returns (bytes4) {
        // Exits must never be blocked by the hook under any circumstances
        return IHooks.beforeRemoveLiquidity.selector;
    }

    function beforeSwap(
        address,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata,
        bytes calldata
    ) external override onlyPoolManager returns (bytes4, BeforeSwapDelta, uint24) {
        PoolId poolId = key.toId();
        (, int24 currentTick, ,) = poolManager.getSlot0(poolId);
        _writeObservation(poolId, currentTick);

        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    // --- Oracle Internal & External Methods ---

    function _writeObservation(PoolId poolId, int24 currentTick) internal {
        uint16 lastIdx = observationIndex[poolId];
        Observation storage lastObs = observations[poolId][lastIdx];
        uint32 currentTimestamp = uint32(block.timestamp);

        if (!lastObs.initialized) {
            observations[poolId][0] = Observation({
                blockTimestamp: currentTimestamp,
                tickCumulative: 0,
                initialized: true
            });
            observationCardinality[poolId] = 1;
            observationIndex[poolId] = 0;
            return;
        }

        if (currentTimestamp != lastObs.blockTimestamp) {
            uint32 delta = currentTimestamp - lastObs.blockTimestamp;
            int56 nextTickCumulative = lastObs.tickCumulative + int56(currentTick) * int56(uint56(delta));
            uint16 nextIdx = (lastIdx + 1) % CARDINALITY;

            observations[poolId][nextIdx] = Observation({
                blockTimestamp: currentTimestamp,
                tickCumulative: nextTickCumulative,
                initialized: true
            });
            observationIndex[poolId] = nextIdx;
            if (observationCardinality[poolId] < CARDINALITY) {
                observationCardinality[poolId] += 1;
            }

            emit ObservationRecorded(poolId, currentTimestamp, currentTick, nextTickCumulative);
        }
    }

    /// @notice Consult the time-weighted average tick over a window
    /// @param poolId The pool identifier
    /// @param window The time window in seconds
    /// @return timeWeightedTick The arithmetic mean tick over the window
    function consult(PoolId poolId, uint32 window) external view returns (int24 timeWeightedTick) {
        (, int24 currentTick, ,) = poolManager.getSlot0(poolId);
        uint16 cardinality = observationCardinality[poolId];
        if (window == 0 || cardinality <= 1) {
            return currentTick;
        }

        uint16 lastIdx = observationIndex[poolId];
        Observation storage latest = observations[poolId][lastIdx];

        int56 currentCumulative = latest.tickCumulative;
        if (block.timestamp > latest.blockTimestamp) {
            currentCumulative += int56(currentTick) * int56(uint56(block.timestamp - latest.blockTimestamp));
        }

        uint32 targetTimestamp = block.timestamp > window ? uint32(block.timestamp - window) : 0;
        uint32 olderTimestamp = latest.blockTimestamp;
        int56 olderCumulative = latest.tickCumulative;

        for (uint16 i = 0; i < cardinality; i++) {
            uint16 idx = (lastIdx + CARDINALITY - i) % CARDINALITY;
            Observation storage obs = observations[poolId][idx];
            if (!obs.initialized) break;
            olderTimestamp = obs.blockTimestamp;
            olderCumulative = obs.tickCumulative;
            if (obs.blockTimestamp <= targetTimestamp) {
                break;
            }
        }

        uint32 timeDelta = uint32(block.timestamp) - olderTimestamp;
        if (timeDelta == 0) {
            return currentTick;
        }

        return int24((currentCumulative - olderCumulative) / int56(uint56(timeDelta)));
    }

    /// @notice Helper to convert tick to sqrtPriceX96
    function getSqrtPriceAtTick(int24 tick) external pure returns (uint160) {
        return TickMath.getSqrtPriceAtTick(tick);
    }

    // --- Unused Hook Callbacks ---

    function beforeInitialize(address, PoolKey calldata, uint160) external pure override returns (bytes4) {
        revert();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure override returns (bytes4, BalanceDelta) {
        revert();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure override returns (bytes4, BalanceDelta) {
        revert();
    }

    function afterSwap(
        address,
        PoolKey calldata,
        IPoolManager.SwapParams calldata,
        BalanceDelta,
        bytes calldata
    ) external pure override returns (bytes4, int128) {
        revert();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure override returns (bytes4) {
        revert();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure override returns (bytes4) {
        revert();
    }
}
