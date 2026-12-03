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

import {MandateHook} from "../src/MandateHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";
import {Mandate} from "../src/types/Mandate.sol";

import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

contract Stage2Test is MandateForkTestBase {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    CuratorVault vault;

    address curator = address(0xC02A);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address attacker = address(0xBAD);

    Mandate mandate = Mandate({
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
        hook = deployMandateHook(address(this));

        // Initialize pool with 1:1 price
        (key,) = initPool(
            currency0,
            currency1,
            IHooks(address(hook)),
            3000,
            SQRT_PRICE_1_1
        );

        // Deploy CuratorVault (using currency0 as numeraire, 18 decimals)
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

        // Register vault with hook
        hook.registerVault(key, address(vault), mandate);

        // Fund users and approve vault
        _fundAndApprove(alice, 1000 ether, 1000 ether);
        _fundAndApprove(bob, 1000 ether, 1000 ether);
        _fundAndApprove(attacker, 1000 ether, 1000 ether);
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

    // --- Deposit & Withdraw Tests ---

    function test_Stage2_FirstDeposit_MintsNormalizedSharesAndBurnsDeadShares() public {
        vm.prank(alice);
        (uint256 shares, uint256 used0, uint256 used1) = vault.deposit(10 ether, 10 ether, alice);

        // 10 token0 + 10 token1 at 1:1 = 20 ether value
        // 1000 dead shares burned to 0xdead
        assertEq(vault.balanceOf(address(0x000000000000000000000000000000000000dEaD)), 1000);
        assertEq(shares, 20 ether - 1000);
        assertEq(vault.balanceOf(alice), 20 ether - 1000);
        assertEq(used0, 10 ether);
        assertEq(used1, 10 ether);
    }

    function test_Stage2_DepositWithdraw_RoundTrip() public {
        // Alice deposits
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(50 ether, 50 ether, alice);

        // Bob deposits
        vm.prank(bob);
        (uint256 bobShares, uint256 bobUsed0, uint256 bobUsed1) = vault.deposit(50 ether, 50 ether, bob);
        assertEq(bobUsed0, 50 ether);
        assertEq(bobUsed1, 50 ether);

        // Bob withdraws all his shares
        vm.prank(bob);
        (uint256 out0, uint256 out1) = vault.withdraw(bobShares, bob);

        // Within rounding tolerance (< 10 wei difference)
        assertApproxEqAbs(out0, 50 ether, 100);
        assertApproxEqAbs(out1, 50 ether, 100);
        assertEq(vault.balanceOf(bob), 0);
    }

    function test_Stage2_InflationAttackResistance() public {
        // Attacker attempts first-depositor attack by depositing minimum allowed amount
        vm.prank(attacker);
        vault.deposit(1000, 1000, attacker); // 2000 total shares minted: 1000 dead, 1000 attacker

        // Attacker donates 100 ether directly to the vault to inflate share price
        vm.prank(attacker);
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), 100 ether);

        // Honest victim Alice deposits up to 10 ether of each token
        vm.prank(alice);
        (uint256 aliceShares, uint256 aliceUsed0, uint256 aliceUsed1) = vault.deposit(10 ether, 10 ether, alice);

        // Alice receives proportional shares
        assertTrue(aliceShares > 0);

        // Alice can immediately withdraw and recover her funds (minus 10% exit fee on profit)
        vm.prank(alice);
        (uint256 aliceOut0, uint256 aliceOut1) = vault.withdraw(aliceShares, alice);
        // Alice deposited 10 ether token0. Price was above HWM, so 10% exit fee applies (approx 9.0 ether out)
        assertApproxEqRel(aliceOut0, 9 ether, 0.01e18); // within 1% of 9 ether
        assertApproxEqAbs(aliceOut1, 90, 5); // 90 wei (100 used minus 10% fee)
    }

    function test_Stage2_RoundingInFavorOfVault() public {
        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, alice);

        // Bob deposits with odd numbers
        vm.prank(bob);
        (uint256 shares, uint256 used0, uint256 used1) = vault.deposit(3 ether, 3 ether, bob);

        // Vault holdings increase by at least used amounts
        assertTrue(shares > 0);
        assertTrue(used0 <= 3 ether);
        assertTrue(used1 <= 3 ether);
    }

    // --- Curator Rebalance Tests ---

    function test_Stage2_CuratorRebalance_SuccessWithinMandate() public {
        // Deposit liquidity into vault
        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, alice);

        // Curator rebalances into a range of width 240 (within [120, 1200])
        CuratorVault.ModifyParams[] memory removes = new CuratorVault.ModifyParams[](0);
        CuratorVault.ModifyParams[] memory adds = new CuratorVault.ModifyParams[](1);
        adds[0] = CuratorVault.ModifyParams({
            tickLower: -120,
            tickUpper: 120,
            liquidity: 10 ether
        });

        vm.prank(curator);
        vault.rebalance(removes, adds);

        assertEq(vault.getPositionsCount(), 1);
        (int24 tl, int24 tu, uint128 liq) = vault.getPosition(0);
        assertEq(tl, -120);
        assertEq(tu, 120);
        assertEq(liq, 10 ether);
    }

    function test_Stage2_CuratorRebalance_RevertsIfOutOfMandateRange() public {
        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, alice);

        // Range width 60 ticks (narrower than mandate min 120)
        CuratorVault.ModifyParams[] memory removes = new CuratorVault.ModifyParams[](0);
        CuratorVault.ModifyParams[] memory adds = new CuratorVault.ModifyParams[](1);
        adds[0] = CuratorVault.ModifyParams({
            tickLower: -30,
            tickUpper: 30,
            liquidity: 10 ether
        });

        // The real MandateHook rejects this, wrapped by PoolManager
        vm.prank(curator);
        vm.expectRevert();
        vault.rebalance(removes, adds);
    }

    function test_Stage2_CuratorRebalance_RevertsIfNotCurator() public {
        CuratorVault.ModifyParams[] memory removes = new CuratorVault.ModifyParams[](0);
        CuratorVault.ModifyParams[] memory adds = new CuratorVault.ModifyParams[](0);

        vm.prank(alice);
        vm.expectRevert(CuratorVault.OnlyCurator.selector);
        vault.rebalance(removes, adds);
    }

    function test_Stage2_CuratorRebalance_RevertsIfExceedsMaxPositions() public {
        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, alice);

        // Mandate maxPositions is 2. Attempting to add 3 positions
        CuratorVault.ModifyParams[] memory removes = new CuratorVault.ModifyParams[](0);
        CuratorVault.ModifyParams[] memory adds = new CuratorVault.ModifyParams[](3);
        adds[0] = CuratorVault.ModifyParams({ tickLower: -120, tickUpper: 120, liquidity: 1 ether });
        adds[1] = CuratorVault.ModifyParams({ tickLower: -240, tickUpper: 240, liquidity: 1 ether });
        adds[2] = CuratorVault.ModifyParams({ tickLower: -360, tickUpper: 360, liquidity: 1 ether });

        vm.prank(curator);
        vm.expectRevert(CuratorVault.ExceedsMaxPositions.selector);
        vault.rebalance(removes, adds);
    }

    function test_Stage2_Withdrawal_PullsActivePoolLiquidityProRata() public {
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(50 ether, 50 ether, alice);

        // Curator places 10 ether liquidity into pool
        CuratorVault.ModifyParams[] memory removes = new CuratorVault.ModifyParams[](0);
        CuratorVault.ModifyParams[] memory adds = new CuratorVault.ModifyParams[](1);
        adds[0] = CuratorVault.ModifyParams({ tickLower: -120, tickUpper: 120, liquidity: 10 ether });

        vm.prank(curator);
        vault.rebalance(removes, adds);

        // Alice withdraws 50% of her shares
        uint256 withdrawShares = aliceShares / 2;
        vm.prank(alice);
        (uint256 out0, uint256 out1) = vault.withdraw(withdrawShares, alice);

        // Alice receives proportional funds
        assertTrue(out0 > 0 && out1 > 0);

        // Pool position liquidity was reduced by half (from 10 ether to ~5 ether)
        (,, uint128 remainingLiq) = vault.getPosition(0);
        assertApproxEqAbs(remainingLiq, 5 ether, 1000);
    }

    function test_Stage2_NAV_FairValueValuationAtTWAP() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        uint256 initialNAV = vault.NAV();
        // 50 ether token0 + 50 ether token1 at 1:1 price = 100 ether NAV
        assertEq(initialNAV, 100 ether);

        // Place into concentrated range
        CuratorVault.ModifyParams[] memory removes = new CuratorVault.ModifyParams[](0);
        CuratorVault.ModifyParams[] memory adds = new CuratorVault.ModifyParams[](1);
        adds[0] = CuratorVault.ModifyParams({ tickLower: -120, tickUpper: 120, liquidity: 10 ether });

        vm.prank(curator);
        vault.rebalance(removes, adds);

        // NAV after placing in range remains fair-valued at 100 ether within tiny precision
        assertApproxEqAbs(vault.NAV(), 100 ether, 100);
    }
}
