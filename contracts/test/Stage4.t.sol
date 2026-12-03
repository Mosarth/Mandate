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
import {TickMath} from "v4-core/libraries/TickMath.sol";

import {MandateHook} from "../src/MandateHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";
import {VaultDeployer} from "../src/VaultDeployer.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {Mandate, VaultStatus} from "../src/types/Mandate.sol";

import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

contract Stage4Test is MandateForkTestBase {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    VaultFactory factory;
    CuratorVault vault;

    address curator = address(0xC02A);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    uint256 curatorBondAmount = 10 ether; // 10 numeraire bond
    // minBondRatioBps = 500 (5%), so maxTVL = 10 / 0.05 = 200 ether.

    Mandate mandate = Mandate({
        minRangeWidthTicks: 120,
        maxRangeWidthTicks: 1200,
        maxPositions: 2,
        maxRebalancesPerEpoch: 3,
        perfFeeBps: 1000, // 10%
        epochLength: 3600, // 1 hour
        twapWindow: 1800,
        maxDrawdownBps: 1500, // 15% max drawdown
        slashBps: 5000, // 50% of excess loss slashed
        minBondRatioBps: 500 // 5% min bond ratio
    });

    function setUp() public {
        initForkAndRouters();
        hook = deployMandateHook(address(this));

        // Deploy Factory
        VaultDeployer deployer = new VaultDeployer();
        factory = new VaultFactory(manager, hook, deployer);
        hook.setFactory(address(factory));

        // Initialize pool at tick 0 (1:1 price)
        (key,) = initPool(currency0, currency1, hook, 3000, 60, SQRT_PRICE_1_1);

        // Distribute funds
        IERC20(Currency.unwrap(currency0)).transfer(curator, 100 ether);
        IERC20(Currency.unwrap(currency1)).transfer(curator, 100 ether);
        IERC20(Currency.unwrap(currency0)).transfer(alice, 1000 ether);
        IERC20(Currency.unwrap(currency1)).transfer(alice, 1000 ether);
        IERC20(Currency.unwrap(currency0)).transfer(bob, 100 ether);
        IERC20(Currency.unwrap(currency1)).transfer(bob, 100 ether);

        // Curator creates vault via factory with 10 ether bond (currency0 is numeraire)
        vm.startPrank(curator);
        IERC20(Currency.unwrap(currency0)).approve(address(factory), type(uint256).max);
        address vaultAddr = factory.createVault(
            key,
            currency0,
            18,
            mandate,
            curatorBondAmount,
            "Mandate Vault",
            "MNDT"
        );
        vault = CuratorVault(vaultAddr);
        IERC20(Currency.unwrap(currency0)).approve(address(vault), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vault), type(uint256).max);
        vm.stopPrank();

        // Alice approvals
        vm.startPrank(alice);
        IERC20(Currency.unwrap(currency0)).approve(address(vault), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vault), type(uint256).max);
        vm.stopPrank();
    }

    function test_Stage4_FactoryEscrowsBondAndComputesTVLCap() public view {
        assertEq(factory.curatorBonds(address(vault)), curatorBondAmount);
        assertEq(factory.vaultCurators(address(vault)), curator);
        // TVL Cap = 10 ether * 10000 / 500 = 200 ether
        assertEq(factory.getTVLCap(address(vault)), 200 ether);
    }

    function test_Stage4_DepositRevertsIfTVLCapExceeded() public {
        // TVL cap is 200 ether. Alice tries to deposit 150 of currency0 and 150 of currency1 (total 300 NAV)
        vm.startPrank(alice);
        vm.expectRevert(CuratorVault.TVLCapExceeded.selector);
        vault.deposit(150 ether, 150 ether, alice);
        vm.stopPrank();
    }

    function test_Stage4_DepositSucceedsWithinTVLCap() public {
        vm.startPrank(alice);
        (uint256 shares, uint256 u0, uint256 u1) = vault.deposit(50 ether, 50 ether, alice);
        vm.stopPrank();

        assertGt(shares, 0);
        assertEq(u0, 50 ether);
        assertEq(u1, 50 ether);
        assertEq(vault.NAV(), 100 ether);
    }

    function test_Stage4_DrawdownBreach_SlashesBond_TransitionsToWindDown() public {
        // Alice deposits 50 c0 and 50 c1 (NAV = 100 ether, price per share = 1.0)
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Advance 1 epoch with no price drop
        vm.warp(block.timestamp + 3601);
        vault.settle();
        assertEq(vault.highWaterMark(), 1e18);

        // Simulate a drawdown breach: drop NAV per share by donating or burning tokens
        // For example, transferring tokens out or price drop.
        // Let's directly burn idle tokens to simulate a loss (or simulate via swap loss)
        // If we burn 25 ether worth of tokens from vault (25% drawdown > 15% maxDrawdownBps)
        // We can prank vault to transfer 25 ether of currency0 away
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency0)).transfer(address(0x1337), 25 ether);

        uint256 navBefore = vault.NAV();
        assertEq(navBefore, 75 ether); // 25% drawdown from 100 ether

        uint256 bondBefore = factory.curatorBonds(address(vault));
        assertEq(bondBefore, curatorBondAmount); // 10 ether

        // Advance epoch
        vm.warp(block.timestamp + 3601);

        // Settle should detect drawdown breach:
        // HWM = 1e18, new price = 0.75e18. Drawdown = 2500 bps (25%).
        // maxDrawdownBps = 1500 bps (15%). Excess drawdown = 1000 bps (10%).
        // nav18 = 75 ether. Excess loss = 75 ether * 1000 / 10000 = 7.5 ether.
        // slashAmount = 7.5 ether * 50% (5000 bps) = 3.75 ether.
        vault.settle();

        // Check vault status transitioned to WindDown
        assertEq(uint8(vault.status()), uint8(VaultStatus.WindDown));

        // Check bond was slashed by 3.75 ether into vault
        uint256 expectedSlash = 3.75 ether;
        assertEq(factory.curatorBonds(address(vault)), curatorBondAmount - expectedSlash);
        // Vault received the slashed numeraire!
        assertEq(IERC20(Currency.unwrap(currency0)).balanceOf(address(vault)), 25 ether + expectedSlash);
    }

    function test_Stage4_InWindDown_DepositsAndRebalancesDisabled() public {
        // Alice deposits
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Cause breach and settle into WindDown
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency0)).transfer(address(0x1337), 25 ether);
        vm.warp(block.timestamp + 3601);
        vault.settle();

        assertEq(uint8(vault.status()), uint8(VaultStatus.WindDown));

        // Deposits revert
        vm.startPrank(alice);
        vm.expectRevert(CuratorVault.VaultInWindDown.selector);
        vault.deposit(10 ether, 10 ether, alice);
        vm.stopPrank();

        // Rebalances revert
        vm.startPrank(curator);
        CuratorVault.ModifyParams[] memory empty = new CuratorVault.ModifyParams[](0);
        vm.expectRevert(CuratorVault.VaultInWindDown.selector);
        vault.rebalance(empty, empty);
        vm.stopPrank();
    }

    function test_Stage4_InWindDown_FollowerCanWithdrawWithZeroExitFee() public {
        // Alice deposits
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(50 ether, 50 ether, alice);

        // Put vault into wind-down
        vm.prank(curator);
        vault.setWindDown();
        assertEq(uint8(vault.status()), uint8(VaultStatus.WindDown));

        // Alice withdraws in wind down
        uint256 aliceBal0Before = IERC20(Currency.unwrap(currency0)).balanceOf(alice);
        uint256 aliceBal1Before = IERC20(Currency.unwrap(currency1)).balanceOf(alice);

        vm.prank(alice);
        (uint256 out0, uint256 out1) = vault.withdraw(aliceShares, alice);

        assertGt(out0, 0);
        assertGt(out1, 0);
        assertEq(IERC20(Currency.unwrap(currency0)).balanceOf(alice), aliceBal0Before + out0);
        assertEq(IERC20(Currency.unwrap(currency1)).balanceOf(alice), aliceBal1Before + out1);
    }

    function test_Stage4_CuratorBondLockupAndWithdrawal() public {
        // Curator cannot withdraw bond without closing vault
        vm.startPrank(curator);
        vm.expectRevert(VaultFactory.VaultNotClosed.selector);
        factory.withdrawBond(address(vault));

        // Curator closes vault
        factory.closeVault(address(vault));
        assertEq(uint8(vault.status()), uint8(VaultStatus.WindDown));

        // Cannot withdraw immediately (2 epochs lockup)
        vm.expectRevert(VaultFactory.BondLocked.selector);
        factory.withdrawBond(address(vault));

        // Advance 2 epochs (2 * 3600 = 7200 seconds)
        vm.warp(block.timestamp + 7201);

        uint256 curatorBalBefore = IERC20(Currency.unwrap(currency0)).balanceOf(curator);
        factory.withdrawBond(address(vault));
        uint256 curatorBalAfter = IERC20(Currency.unwrap(currency0)).balanceOf(curator);

        assertEq(curatorBalAfter - curatorBalBefore, curatorBondAmount);
        assertEq(factory.curatorBonds(address(vault)), 0);
        vm.stopPrank();
    }
}
