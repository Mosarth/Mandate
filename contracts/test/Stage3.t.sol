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
import {Currency, CurrencyLibrary} from "v4-core/types/Currency.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HookMiner} from "@uniswap/v4-periphery/test/shared/HookMiner.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";

import {MandateHook} from "../src/MandateHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";
import {Mandate} from "../src/types/Mandate.sol";

import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

contract Stage3Test is MandateForkTestBase {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    CuratorVault vault;

    address curator = address(0xC02A);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    Mandate mandate = Mandate({
        minRangeWidthTicks: 120,
        maxRangeWidthTicks: 1200,
        maxPositions: 2,
        maxRebalancesPerEpoch: 3,
        perfFeeBps: 1000, // 10% performance fee
        epochLength: 3600, // 1 hour
        twapWindow: 1800,
        maxDrawdownBps: 1500,
        slashBps: 5000,
        minBondRatioBps: 500
    });

    function setUp() public {
        initForkAndRouters();
        hook = deployMandateHook(address(this));

        (key,) = initPool(
            currency0,
            currency1,
            IHooks(address(hook)),
            3000,
            SQRT_PRICE_1_1
        );

        vault = new CuratorVault(
            manager,
            hook,
            key,
            currency0,
            18,
            curator,
            address(this),
            "Mandate Vault Share",
            "MVS"
        );

        hook.registerVault(key, address(vault), mandate);

        _fundAndApprove(alice, 1000 ether, 1000 ether);
        _fundAndApprove(bob, 1000 ether, 1000 ether);
        _fundAndApprove(curator, 1000 ether, 1000 ether);
    }

    function _fundAndApprove(address user, uint256 amount0, uint256 amount1) internal {
        IERC20 token0 = IERC20(Currency.unwrap(currency0));
        IERC20 token1 = IERC20(Currency.unwrap(currency1));

        deal(Currency.unwrap(currency0), user, amount0);
        deal(Currency.unwrap(currency1), user, amount1);

        vm.startPrank(user);
        token0.approve(address(vault), type(uint256).max);
        token1.approve(address(vault), type(uint256).max);
        token0.approve(address(manager), type(uint256).max);
        token1.approve(address(manager), type(uint256).max);
        vm.stopPrank();
    }

    // --- High-Water Mark Fee Tests ---

    function test_Stage3_Settle_HandComputedFee() public {
        // Initial deposit: 50 ether token0 + 50 ether token1 = 100 ether total NAV
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        uint256 initialHWM = vault.highWaterMark();
        assertEq(initialHWM, 1e18);

        // Vault earns 20 ether in profit (simulated by incoming yield / fees into vault)
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), 20 ether);

        uint256 preSettleNAV = vault.NAV();
        assertEq(preSettleNAV, 120 ether);

        uint256 prePrice = vault.sharePrice();
        // 120 ether NAV / 100 ether shares = 1.2e18 share price (approx due to 1000 dead shares)
        assertApproxEqAbs(prePrice, 1.2e18, 1e14);

        // Advance time past epochLength (3600 seconds)
        vm.warp(block.timestamp + 3600);

        // Settle epoch
        (uint256 feeShares, uint256 newHWM) = vault.settle();

        // Profit = (1.2e18 - 1.0e18) * 100 = 20 ether
        // Fee value = 10% * 20 ether = 2 ether
        // Dilution feeShares = totalShares * feeValue / (NAV - feeValue) = 100 * 2 / (120 - 2) = ~1.6949 ether shares
        assertTrue(feeShares > 0);
        assertApproxEqAbs(feeShares, 1.6949 ether, 0.01 ether);
        assertEq(vault.balanceOf(curator), feeShares);

        // Post-fee price becomes new HWM: 120 / (100 + 1.6949) = ~1.1799e18
        assertTrue(newHWM > initialHWM);
        assertApproxEqAbs(newHWM, 1.18e18, 0.01e18);
        assertEq(vault.highWaterMark(), newHWM);
    }

    function test_Stage3_RevertIfEpochNotElapsed() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Attempting to settle before 3600 seconds elapses
        vm.warp(block.timestamp + 1000);
        vm.expectRevert();
        vault.settle();
    }

    function test_Stage3_MidEpochPriceSpike_Reverses_ZeroFee() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Mid-epoch price spike (e.g. at t + 1000)
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), 50 ether);
        assertTrue(vault.sharePrice() > 1e18);

        // Before epoch ends, price reverses back to initial (e.g. trading loss)
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency0)).transfer(address(0xDEAD), 50 ether);
        assertEq(vault.sharePrice(), 1e18);

        // Advance to end of epoch
        vm.warp(block.timestamp + 3600);

        (uint256 feeShares, uint256 postHWM) = vault.settle();

        // Mid-epoch spike produced zero fee!
        assertEq(feeShares, 0);
        assertEq(postHWM, 1e18);
        assertEq(vault.balanceOf(curator), 0);
    }

    function test_Stage3_ExitFee_OnWithdrawalAboveHWM() public {
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(50 ether, 50 ether, alice);

        // Vault profits 20 ether, so share price = 1.2e18
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), 20 ether);

        // Alice withdraws half of her shares
        uint256 withdrawShares = aliceShares / 2;

        vm.prank(alice);
        vault.withdraw(withdrawShares, alice);

        // Performance fee on Alice's exiting shares was moved to curator
        uint256 curatorFeeShares = vault.balanceOf(curator);
        assertTrue(curatorFeeShares > 0);

        // HWM was NOT changed on exit
        assertEq(vault.highWaterMark(), 1e18);
    }

    function test_Stage3_HWM_Monotonic() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        uint256 hwm0 = vault.highWaterMark();

        // Epoch 1: Profit
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), 10 ether);
        vm.warp(block.timestamp + 3600);
        (, uint256 hwm1) = vault.settle();
        assertTrue(hwm1 > hwm0);

        // Epoch 2: Loss
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency0)).transfer(address(0xDEAD), 5 ether);
        vm.warp(block.timestamp + 3600);
        (, uint256 hwm2) = vault.settle();
        assertEq(hwm2, hwm1); // HWM did NOT decrease!

        // Epoch 3: Flat
        vm.warp(block.timestamp + 3600);
        (, uint256 hwm3) = vault.settle();
        assertEq(hwm3, hwm2); // HWM remained flat
    }

    function testFuzz_Stage3_FeeAtMostPerfFeeBpsOfProfit(uint32 profitAmount) public {
        vm.assume(profitAmount > 10_000 && profitAmount < 100_000 ether);

        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, alice);

        IERC20(Currency.unwrap(currency0)).transfer(address(vault), profitAmount);

        vm.warp(block.timestamp + 3600);
        (uint256 feeShares,) = vault.settle();

        // Fee value in shares must never exceed perfFeeBps (10%) of profit
        uint256 feeValue = FullMath.mulDiv(feeShares, vault.sharePrice(), 1e18);
        assertTrue(feeValue <= uint256(profitAmount) * mandate.perfFeeBps / 10_000 + 100);
    }
}
