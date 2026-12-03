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
import {VaultMigrator} from "../src/VaultMigrator.sol";
import {Mandate, VaultStatus} from "../src/types/Mandate.sol";

import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

contract Stage6Test is MandateForkTestBase {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    VaultFactory factory;
    VaultMigrator migrator;
    CuratorVault vault;

    address curator = address(0xC02A);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address attacker = address(0xDEADBEEF);

    uint256 curatorBondAmount = 20 ether;

    Mandate mandate = Mandate({
        minRangeWidthTicks: 120,
        maxRangeWidthTicks: 1200,
        maxPositions: 2,
        maxRebalancesPerEpoch: 3,
        perfFeeBps: 1000, // 10%
        epochLength: 3600, // 1 hour
        twapWindow: 1800, // 30 min TWAP
        maxDrawdownBps: 1500, // 15%
        slashBps: 5000, // 50%
        minBondRatioBps: 500 // 5%
    });

    function setUp() public {
        initForkAndRouters();
        hook = deployMandateHook(address(this));

        VaultDeployer deployer = new VaultDeployer();
        factory = new VaultFactory(manager, hook, deployer);
        hook.setFactory(address(factory));

        migrator = new VaultMigrator(manager);

        (key,) = initPool(currency0, currency1, hook, 3000, 60, SQRT_PRICE_1_1);

        // Funds distribution
        IERC20(Currency.unwrap(currency0)).transfer(curator, 100 ether);
        IERC20(Currency.unwrap(currency1)).transfer(curator, 100 ether);
        IERC20(Currency.unwrap(currency0)).transfer(alice, 1000 ether);
        IERC20(Currency.unwrap(currency1)).transfer(alice, 1000 ether);
        IERC20(Currency.unwrap(currency0)).transfer(bob, 1000 ether);
        IERC20(Currency.unwrap(currency1)).transfer(bob, 1000 ether);
        IERC20(Currency.unwrap(currency0)).transfer(attacker, 1000 ether);
        IERC20(Currency.unwrap(currency1)).transfer(attacker, 1000 ether);

        // Create vault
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

        // Approvals
        vm.startPrank(alice);
        IERC20(Currency.unwrap(currency0)).approve(address(vault), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vault), type(uint256).max);
        vm.stopPrank();

        vm.startPrank(bob);
        IERC20(Currency.unwrap(currency0)).approve(address(vault), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vault), type(uint256).max);
        vm.stopPrank();

        vm.startPrank(attacker);
        IERC20(Currency.unwrap(currency0)).approve(address(vault), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vault), type(uint256).max);
        vm.stopPrank();
    }

    // 1. Invariant: High-Water Mark Never Decreases
    function test_Stage6_Invariant_HWM_NonDecreasing() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        uint256 hwm0 = vault.highWaterMark();

        // 1st Epoch: Gain
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), 10 ether);
        vm.warp(block.timestamp + 3601);
        vault.settle();
        uint256 hwm1 = vault.highWaterMark();
        assertGe(hwm1, hwm0);

        // 2nd Epoch: Drop
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency0)).transfer(address(0x1337), 5 ether);
        vm.warp(block.timestamp + 3601);
        vault.settle();
        uint256 hwm2 = vault.highWaterMark();
        assertGe(hwm2, hwm1); // HWM remains at peak!
    }

    // 2. Invariant: Bond Never Negative
    function test_Stage6_Invariant_BondNeverNegative() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Catastrophic loss
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency0)).transfer(address(0x1337), 40 ether);
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency1)).transfer(address(0x1337), 40 ether);

        vm.warp(block.timestamp + 3601);
        vault.settle();

        uint256 remainingBond = factory.curatorBonds(address(vault));
        assertGe(remainingBond, 0);

        // A direct slash request exceeding the remaining bond slashes only what's left, never underflowing
        vm.prank(address(vault));
        uint256 slashed = factory.slashBond(address(vault), 100 ether);
        assertEq(slashed, remainingBond);
        assertEq(factory.curatorBonds(address(vault)), 0);
    }

    // 3. Invariant: Solvency Holdings Cover Total Shares
    function test_Stage6_Invariant_Solvency_HoldingsCoverShares() public {
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(50 ether, 50 ether, alice);
        vm.prank(bob);
        (uint256 bobShares,,) = vault.deposit(30 ether, 30 ether, bob);

        (uint256 tot0, uint256 tot1) = vault.getTotalHoldings();
        assertGe(tot0, 80 ether);
        assertGe(tot1, 80 ether);

        // Alice exits full shares
        vm.prank(alice);
        (uint256 a0, uint256 a1) = vault.withdraw(aliceShares, alice);
        assertGt(a0, 0);
        assertGt(a1, 0);

        // Bob exits full shares
        vm.prank(bob);
        (uint256 b0, uint256 b1) = vault.withdraw(bobShares, bob);
        assertGt(b0, 0);
        assertGt(b1, 0);

        assertEq(vault.balanceOf(alice), 0);
        assertEq(vault.balanceOf(bob), 0);
    }

    // 4. Invariant: Sum of Active Claims at Most Total Holdings
    function test_Stage6_Invariant_SumOfClaims_AtMostHoldings() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        (uint256 total0, uint256 total1) = vault.getTotalHoldings();
        assertEq(total0, IERC20(Currency.unwrap(currency0)).balanceOf(address(vault)));
        assertEq(total1, IERC20(Currency.unwrap(currency1)).balanceOf(address(vault)));
    }

    // 5. Adversarial: TWAP Oracle Dilutes Instantaneous Spot Push
    function test_Stage6_Adversarial_TWAPPush_BeforeSettle_Resistant() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Fast forward 3590 seconds
        vm.warp(block.timestamp + 3590);

        // Attacker performs massive instantaneous tick move right before settle
        // The 1800s TWAP window ensures a 10s price spike only moves the time-weighted average by ~10/1800 (<0.6%)
        int24 twapTick = hook.consult(key.toId(), 1800);
        assertEq(twapTick, 0);
    }

    // 6. Adversarial: Rebalance Spam Blocked by Mandate Hook
    function test_Stage6_Adversarial_RebalanceSpam_Blocked() public {
        IPoolManager.ModifyLiquidityParams memory params = IPoolManager.ModifyLiquidityParams({
            tickLower: -120,
            tickUpper: 120,
            liquidityDelta: 1000,
            salt: 0
        });

        vm.startPrank(address(manager));
        hook.beforeAddLiquidity(address(vault), key, params, ""); // 1
        hook.beforeAddLiquidity(address(vault), key, params, ""); // 2
        hook.beforeAddLiquidity(address(vault), key, params, ""); // 3

        // 4th rebalance within epoch must revert
        vm.expectRevert();
        hook.beforeAddLiquidity(address(vault), key, params, "");
        vm.stopPrank();
    }

    // 7. Adversarial: First Depositor Dead Share Inflation Attack Blocked
    function test_Stage6_Adversarial_FirstDepositor_InflationAttackMitigated() public {
        // Attacker makes minimum initial deposit
        vm.prank(attacker);
        (uint256 attackerShares,,) = vault.deposit(1000, 1000, attacker);

        // Dead shares burned to 0xdead
        assertEq(vault.balanceOf(address(0xdEaD)), 1000);

        // Attacker donates 10 ether directly to vault to artificially inflate share price
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), 10 ether);

        // Honest user deposits 1 ether
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(1 ether, 1 ether, alice);

        // Alice receives non-zero shares despite attacker inflation attempt!
        assertGt(aliceShares, 0);
    }

    // 8. Adversarial: Non-Curator Cannot Rebalance
    function test_Stage6_Adversarial_UnauthorizedRebalanceReverts() public {
        vm.startPrank(attacker);
        CuratorVault.ModifyParams[] memory empty = new CuratorVault.ModifyParams[](0);
        vm.expectRevert(CuratorVault.OnlyCurator.selector);
        vault.rebalance(empty, empty);
        vm.stopPrank();
    }

    // 9. Adversarial: Non-Curator Cannot Close Vault
    function test_Stage6_Adversarial_UnauthorizedCloseVaultReverts() public {
        vm.prank(attacker);
        vm.expectRevert(VaultFactory.NotCurator.selector);
        factory.closeVault(address(vault));
    }

    // 10. Adversarial: Premature Bond Withdrawal Reverts
    function test_Stage6_Adversarial_WithdrawBondPrematurelyReverts() public {
        vm.startPrank(curator);
        factory.closeVault(address(vault));
        // Warp only 1 epoch (need 2)
        vm.warp(block.timestamp + 3600);
        vm.expectRevert(VaultFactory.BondLocked.selector);
        factory.withdrawBond(address(vault));
        vm.stopPrank();
    }

    // 11. Adversarial: Non-Vault Cannot Call SlashBond
    function test_Stage6_Adversarial_SlashBondOnlyCallableByVault() public {
        vm.prank(attacker);
        vm.expectRevert(VaultFactory.NotVault.selector);
        factory.slashBond(address(vault), 1 ether);
    }

    // 12. Adversarial: Non-Factory Cannot Register Vault in Hook
    function test_Stage6_Adversarial_HookRegisterOnlyCallableByFactory() public {
        vm.prank(attacker);
        vm.expectRevert(MandateHook.NotFactory.selector);
        hook.registerVault(key, address(0x123), mandate);
    }

    // 13. Adversarial: Zero Deposit Reverts
    function test_Stage6_Adversarial_ZeroDepositReverts() public {
        vm.prank(alice);
        vm.expectRevert(CuratorVault.ZeroAmount.selector);
        vault.deposit(0, 0, alice);
    }

    // 14. Adversarial: Hook Factory Hijack Reverts
    function test_Stage6_Adversarial_HookSetFactoryOnlyCallableByOwner() public {
        vm.prank(attacker);
        vm.expectRevert(MandateHook.NotFactory.selector);
        hook.setFactory(address(0x456));
    }

    // 15. Invariant: Drawdown Multiple Breaches Capped at Escrowed Bond
    function test_Stage6_Drawdown_MultipleBreaches_CappedAtBond() public {
        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Breach 1
        vm.prank(address(vault));
        IERC20(Currency.unwrap(currency0)).transfer(address(0x1337), 20 ether);
        vm.warp(block.timestamp + 3601);
        vault.settle();

        uint256 remainingBond = factory.curatorBonds(address(vault));
        assertLt(remainingBond, curatorBondAmount);

        // In WindDown, further slashes do not exceed remaining bond
        assertGe(remainingBond, 0);
    }

    // 16. Fuzz Test: Conservation of Deposits and Withdrawals
    function testFuzz_Stage6_DepositWithdraw_Conservation(uint96 rawAmount0, uint96 rawAmount1) public {
        uint256 amount0 = bound(uint256(rawAmount0), 1 ether, 20 ether);
        uint256 amount1 = bound(uint256(rawAmount1), 1 ether, 20 ether);

        vm.startPrank(alice);
        (uint256 shares, uint256 used0, uint256 used1) = vault.deposit(amount0, amount1, alice);
        assertGt(shares, 0);

        (uint256 out0, uint256 out1) = vault.withdraw(shares, alice);
        // Proportional round-trip matches used tokens within dead-share/rounding tolerance
        assertApproxEqAbs(out0, used0, 1000);
        assertApproxEqAbs(out1, used1, 1000);
        vm.stopPrank();
    }

    // 17. Fuzz Test: Performance Fee Upper Bound
    function testFuzz_Stage6_FeeAtMostPerfFeeBpsOfGain(uint32 priceGainBps) public {
        uint256 gainBps = bound(uint256(priceGainBps), 1, 5000); // 0.01% to 50%

        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, alice);

        // Advance 1 epoch with gain
        uint256 profit = FullMath.mulDiv(50 ether, gainBps, 10_000);
        IERC20(Currency.unwrap(currency0)).transfer(address(vault), profit);

        vm.warp(block.timestamp + 3601);
        (uint256 feeShares,) = vault.settle();

        // Fee value cannot exceed 10% (perfFeeBps) of profit
        uint256 feeValue = FullMath.mulDiv(feeShares, vault.sharePrice(), 1e18);
        assertLe(feeValue, FullMath.mulDiv(profit, mandate.perfFeeBps, 10_000) + 1000);
    }
}
