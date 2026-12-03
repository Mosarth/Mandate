// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {HookMiner} from "@uniswap/v4-periphery/test/shared/HookMiner.sol";
import {MandateHook} from "../src/MandateHook.sol";
import {Mandate, VaultStatus} from "../src/types/Mandate.sol";

import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

contract Stage1Test is MandateForkTestBase {
    using PoolIdLibrary for PoolKey;

    address factory = address(0xFAC7041);
    address vault = address(0xBA017);
    address nonVaultLp = address(0x19);

    Mandate defaultMandate = Mandate({
        minRangeWidthTicks: 120,
        maxRangeWidthTicks: 1200,
        maxPositions: 2,
        maxRebalancesPerEpoch: 3,
        perfFeeBps: 1000,
        epochLength: 3600,
        twapWindow: 1800,
        maxDrawdownBps: 1500,
        slashBps: 5000,
        minBondRatioBps: 500
    });

    function setUp() public {
        initForkAndRouters();

        uint160 flags = uint160(
            Hooks.AFTER_INITIALIZE_FLAG |
            Hooks.BEFORE_ADD_LIQUIDITY_FLAG |
            Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG |
            Hooks.BEFORE_SWAP_FLAG
        );

        bytes memory constructorArgs = abi.encode(manager, factory);
        (address hookAddress, bytes32 salt) = HookMiner.find(
            address(this),
            flags,
            type(MandateHook).creationCode,
            constructorArgs
        );

        hook = new MandateHook{salt: salt}(manager, factory);
        require(address(hook) == hookAddress, "Hook address mismatch");

        // Initialize pool
        (key,) = initPool(
            currency0,
            currency1,
            IHooks(address(hook)),
            3000,
            SQRT_PRICE_1_1
        );

        // Register vault
        vm.prank(factory);
        hook.registerVault(key, vault, defaultMandate);
    }

    // --- Registry Tests ---

    function test_Stage1_Registry_RevertIfNotFactory() public {
        vm.prank(address(0xDEAD));
        vm.expectRevert(MandateHook.NotFactory.selector);
        hook.registerVault(key, address(0x123), defaultMandate);
    }

    function test_Stage1_Registry_RevertIfAlreadyRegistered() public {
        vm.prank(factory);
        vm.expectRevert(MandateHook.VaultAlreadyRegistered.selector);
        hook.registerVault(key, vault, defaultMandate);
    }

    function test_Stage1_Registry_RevertIfInvalidParams() public {
        Mandate memory bad = defaultMandate;
        bad.minRangeWidthTicks = 0; // invalid width

        vm.prank(factory);
        vm.expectRevert(MandateHook.InvalidMandateParameters.selector);
        hook.registerVault(key, address(0x999), bad);

        bad = defaultMandate;
        bad.maxPositions = 4; // exceeds cap 3
        vm.prank(factory);
        vm.expectRevert(MandateHook.InvalidMandateParameters.selector);
        hook.registerVault(key, address(0x999), bad);

        bad = defaultMandate;
        bad.perfFeeBps = 2001; // exceeds cap 2000
        vm.prank(factory);
        vm.expectRevert(MandateHook.InvalidMandateParameters.selector);
        hook.registerVault(key, address(0x999), bad);
    }

    // --- Non-Vault Pass Through Tests ---

    function test_Stage1_NonVaultLP_AddsLiquidityUnaffected() public {
        // Non-vault LP adding an out-of-mandate range (e.g. 60 ticks width, while default min is 120)
        vm.prank(address(manager));
        bytes4 selector = hook.beforeAddLiquidity(
            nonVaultLp,
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -30,
                tickUpper: 30, // width 60
                liquidityDelta: 1000,
                salt: 0
            }),
            ""
        );
        assertEq(selector, IHooks.beforeAddLiquidity.selector);
    }

    function test_Stage1_NonVaultLP_RemovesLiquidityUnaffected() public view {
        bytes4 selector = hook.beforeRemoveLiquidity(
            nonVaultLp,
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -30,
                tickUpper: 30,
                liquidityDelta: -1000,
                salt: 0
            }),
            ""
        );
        assertEq(selector, IHooks.beforeRemoveLiquidity.selector);
    }

    // --- Registered Vault Enforcement Tests ---

    function test_Stage1_Vault_AddLiquiditySuccessWithinMandate() public {
        // Width 240 ticks (within [120, 1200])
        vm.prank(address(manager));
        bytes4 selector = hook.beforeAddLiquidity(
            vault,
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -120,
                tickUpper: 120,
                liquidityDelta: 1000,
                salt: 0
            }),
            ""
        );
        assertEq(selector, IHooks.beforeAddLiquidity.selector);
    }

    function test_Stage1_Vault_RevertIfRangeTooNarrow() public {
        // Width 60 ticks < min 120
        vm.prank(address(manager));
        vm.expectRevert(
            abi.encodeWithSelector(MandateHook.RangeWidthOutOfMandate.selector, int24(60), int24(120), int24(1200))
        );
        hook.beforeAddLiquidity(
            vault,
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -30,
                tickUpper: 30,
                liquidityDelta: 1000,
                salt: 0
            }),
            ""
        );
    }

    function test_Stage1_Vault_RevertIfRangeTooWide() public {
        // Width 1400 ticks > max 1200
        vm.prank(address(manager));
        vm.expectRevert(
            abi.encodeWithSelector(MandateHook.RangeWidthOutOfMandate.selector, int24(1400), int24(120), int24(1200))
        );
        hook.beforeAddLiquidity(
            vault,
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -700,
                tickUpper: 700,
                liquidityDelta: 1000,
                salt: 0
            }),
            ""
        );
    }

    function test_Stage1_Vault_RebalanceCountCapAndEpochReset() public {
        // Max rebalances = 3
        IPoolManager.ModifyLiquidityParams memory params = IPoolManager.ModifyLiquidityParams({
            tickLower: -120,
            tickUpper: 120,
            liquidityDelta: 1000,
            salt: 0
        });

        vm.startPrank(address(manager));
        hook.beforeAddLiquidity(vault, key, params, ""); // 1
        hook.beforeAddLiquidity(vault, key, params, ""); // 2
        hook.beforeAddLiquidity(vault, key, params, ""); // 3

        // 4th rebalance in same epoch should revert
        vm.expectRevert(
            abi.encodeWithSelector(MandateHook.RebalanceLimitExceeded.selector, uint16(3), uint16(3))
        );
        hook.beforeAddLiquidity(vault, key, params, "");
        vm.stopPrank();

        // Warp time to next epoch
        vm.warp(block.timestamp + defaultMandate.epochLength);

        // Can rebalance again in new epoch
        vm.prank(address(manager));
        bytes4 selector = hook.beforeAddLiquidity(vault, key, params, "");
        assertEq(selector, IHooks.beforeAddLiquidity.selector);
    }

    function test_Stage1_Vault_WindDownBlocksAddLiquidity() public {
        // Trigger wind down
        vm.prank(vault);
        hook.setWindDown(vault);

        vm.prank(address(manager));
        vm.expectRevert(MandateHook.VaultInWindDown.selector);
        hook.beforeAddLiquidity(
            vault,
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -120,
                tickUpper: 120,
                liquidityDelta: 1000,
                salt: 0
            }),
            ""
        );
    }

    function test_Stage1_Vault_RemovalNeverBlockedEvenInWindDown() public {
        // Trigger wind down
        vm.prank(vault);
        hook.setWindDown(vault);

        // Removal must never revert!
        bytes4 selector = hook.beforeRemoveLiquidity(
            vault,
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -120,
                tickUpper: 120,
                liquidityDelta: -1000,
                salt: 0
            }),
            ""
        );
        assertEq(selector, IHooks.beforeRemoveLiquidity.selector);
    }

    // --- TWAP Oracle Tests ---

    function test_Stage1_Oracle_ConsultReturnsInitialTick() public view {
        int24 twap = hook.consult(key.toId(), 1800);
        assertEq(twap, 0); // SQRT_PRICE_1_1 corresponds to tick 0
    }

    function test_Stage1_Oracle_ConsultComputesTWAP() public {
        PoolId poolId = key.toId();

        // Perform swap or simulate observation write across time
        vm.warp(block.timestamp + 600); // 10 minutes later

        // Simulate swap in pool
        IPoolManager.SwapParams memory swapParams = IPoolManager.SwapParams({
            zeroForOne: true,
            amountSpecified: -100,
            sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
        });

        vm.prank(address(manager));
        hook.beforeSwap(address(this), key, swapParams, "");

        int24 twap = hook.consult(poolId, 1800);
        assertEq(twap, 0);
    }
}
