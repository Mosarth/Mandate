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
import {VaultDeployer} from "../src/VaultDeployer.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {VaultMigrator} from "../src/VaultMigrator.sol";
import {Mandate, VaultStatus} from "../src/types/Mandate.sol";

import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

contract Stage5Test is MandateForkTestBase {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    VaultFactory factory;
    VaultMigrator migrator;
    CuratorVault vaultA;
    CuratorVault vaultB;

    address curatorA = address(0xC02A);
    address curatorB = address(0xC02B);
    address alice = address(0xA11CE);

    uint256 curatorBondAmount = 20 ether;

    Mandate mandateA = Mandate({
        minRangeWidthTicks: 120,
        maxRangeWidthTicks: 1200,
        maxPositions: 2,
        maxRebalancesPerEpoch: 3,
        perfFeeBps: 1000, // 10%
        epochLength: 3600,
        twapWindow: 1800,
        maxDrawdownBps: 1500,
        slashBps: 5000,
        minBondRatioBps: 500 // 5%
    });

    Mandate mandateB = Mandate({
        minRangeWidthTicks: 120,
        maxRangeWidthTicks: 1200,
        maxPositions: 2,
        maxRebalancesPerEpoch: 3,
        perfFeeBps: 1500, // 15%
        epochLength: 3600,
        twapWindow: 1800,
        maxDrawdownBps: 1500,
        slashBps: 5000,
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

        // Funds
        IERC20(Currency.unwrap(currency0)).transfer(curatorA, 100 ether);
        IERC20(Currency.unwrap(currency0)).transfer(curatorB, 100 ether);
        IERC20(Currency.unwrap(currency0)).transfer(alice, 1000 ether);
        IERC20(Currency.unwrap(currency1)).transfer(alice, 1000 ether);

        // Deploy Vault A
        vm.startPrank(curatorA);
        IERC20(Currency.unwrap(currency0)).approve(address(factory), type(uint256).max);
        address addrA = factory.createVault(
            key,
            currency0,
            18,
            mandateA,
            curatorBondAmount,
            "Vault A",
            "MNDT-A"
        );
        vaultA = CuratorVault(addrA);
        vm.stopPrank();

        // Deploy Vault B
        vm.startPrank(curatorB);
        IERC20(Currency.unwrap(currency0)).approve(address(factory), type(uint256).max);
        address addrB = factory.createVault(
            key,
            currency0,
            18,
            mandateB,
            curatorBondAmount,
            "Vault B",
            "MNDT-B"
        );
        vaultB = CuratorVault(addrB);
        vm.stopPrank();

        // Alice approvals
        vm.startPrank(alice);
        IERC20(Currency.unwrap(currency0)).approve(address(vaultA), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vaultA), type(uint256).max);
        IERC20(Currency.unwrap(currency0)).approve(address(vaultB), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vaultB), type(uint256).max);
        IERC20(address(vaultA)).approve(address(migrator), type(uint256).max);
        IERC20(address(vaultB)).approve(address(migrator), type(uint256).max);
        vm.stopPrank();
    }

    function test_Stage5_Migrate_SuccessSamePool() public {
        // Alice deposits 50 c0 and 50 c1 into Vault A
        vm.prank(alice);
        (uint256 sharesA,,) = vaultA.deposit(50 ether, 50 ether, alice);
        assertGt(sharesA, 0);

        uint256 aliceValBefore = FullMath.mulDiv(sharesA, vaultA.sharePrice(), 1e18);

        // Alice migrates directly via vaultA.migrate() to Vault B
        vm.prank(alice);
        (uint256 sharesB, uint256 rem0, uint256 rem1) = vaultA.migrate(address(vaultB), sharesA, 0);

        assertGt(sharesB, 0);
        assertEq(vaultA.balanceOf(alice), 0);
        assertEq(vaultB.balanceOf(alice), sharesB);

        // Check value preservation: aliceValAfter = sharesB * p_B + rem0 + rem1
        uint256 aliceValAfter = FullMath.mulDiv(sharesB, vaultB.sharePrice(), 1e18) + rem0 + rem1;
        assertApproxEqAbs(aliceValAfter, aliceValBefore, 2000); // within rounding/dust
    }

    function test_Stage5_Migrate_WithExitFee_WhenAboveHWM() public {
        // Alice deposits 50 c0 and 50 c1 into Vault A
        vm.prank(alice);
        (uint256 sharesA,,) = vaultA.deposit(50 ether, 50 ether, alice);

        // Vault A gains 20 ether profit in currency0
        IERC20(Currency.unwrap(currency0)).transfer(address(vaultA), 20 ether);

        uint256 priceBefore = vaultA.sharePrice();
        assertGt(priceBefore, vaultA.highWaterMark());

        uint256 aliceValBefore = FullMath.mulDiv(sharesA, priceBefore, 1e18);
        uint256 profitPerShare = priceBefore - vaultA.highWaterMark();
        uint256 feePerShare = FullMath.mulDiv(profitPerShare, mandateA.perfFeeBps, 10_000);
        uint256 expectedFeeShares = FullMath.mulDiv(sharesA, feePerShare, priceBefore);
        uint256 expectedFeeValue = FullMath.mulDiv(expectedFeeShares, priceBefore, 1e18);

        // Alice migrates to Vault B
        vm.prank(alice);
        (uint256 sharesB, uint256 rem0, uint256 rem1) = vaultA.migrate(address(vaultB), sharesA, 0);

        // Curator A received the exit fee shares!
        assertEq(vaultA.balanceOf(curatorA), expectedFeeShares);

        // Alice value after migration matches value before minus exit fee!
        uint256 aliceValAfter = FullMath.mulDiv(sharesB, vaultB.sharePrice(), 1e18) + rem0 + rem1;
        assertApproxEqAbs(aliceValAfter, aliceValBefore - expectedFeeValue, 2000);
    }

    function test_Stage5_Migrate_FromWindDownSource() public {
        // Alice deposits into Vault A
        vm.prank(alice);
        (uint256 sharesA,,) = vaultA.deposit(50 ether, 50 ether, alice);

        // Curator A closes Vault A -> WindDown
        vm.prank(curatorA);
        factory.closeVault(address(vaultA));
        assertEq(uint8(vaultA.status()), uint8(VaultStatus.WindDown));

        // Alice migrates from WindDown Vault A to active Vault B
        vm.prank(alice);
        (uint256 sharesB, uint256 rem0, uint256 rem1) = vaultA.migrate(address(vaultB), sharesA, 0);

        assertGt(sharesB, 0);
        assertEq(vaultA.balanceOf(alice), 0);
        assertEq(vaultB.balanceOf(alice), sharesB);
        // In wind-down, exit fee is 0, so value is preserved
        uint256 aliceValAfter = FullMath.mulDiv(sharesB, vaultB.sharePrice(), 1e18) + rem0 + rem1;
        assertApproxEqAbs(aliceValAfter, 100 ether, 2000);
    }

    function test_Stage5_Migrate_RevertsIfDestinationInWindDown() public {
        // Alice deposits into Vault A
        vm.prank(alice);
        (uint256 sharesA,,) = vaultA.deposit(50 ether, 50 ether, alice);

        // Vault B is put in WindDown
        vm.prank(curatorB);
        factory.closeVault(address(vaultB));
        assertEq(uint8(vaultB.status()), uint8(VaultStatus.WindDown));

        // Migration to WindDown destination must revert
        vm.prank(alice);
        vm.expectRevert(CuratorVault.DestinationInWindDown.selector);
        vaultA.migrate(address(vaultB), sharesA, 0);
    }

    function test_Stage5_Migrate_RevertsIfTVLCapExceededInDestination() public {
        // Vault B TVL cap is 20 ether bond * 10000 / 500 = 400 ether.
        // Let's create a Vault C with a tiny 0.1 ether bond (TVL cap = 2 ether).
        vm.startPrank(curatorB);
        IERC20(Currency.unwrap(currency0)).approve(address(factory), type(uint256).max);
        address addrC = factory.createVault(
            key,
            currency0,
            18,
            mandateB,
            0.1 ether, // TVL cap = 2 ether
            "Vault C",
            "MNDT-C"
        );
        CuratorVault vaultC = CuratorVault(addrC);
        vm.stopPrank();

        // Alice deposits 50 c0 and 50 c1 (100 NAV) into Vault A
        vm.prank(alice);
        (uint256 sharesA,,) = vaultA.deposit(50 ether, 50 ether, alice);

        // Attempting to migrate 100 NAV into Vault C (cap 2 ether) must revert TVLCapExceeded
        vm.prank(alice);
        vm.expectRevert(CuratorVault.TVLCapExceeded.selector);
        vaultA.migrate(address(vaultC), sharesA, 0);
    }

    function test_Stage5_Migrate_ViaVaultMigratorContract() public {
        // Alice deposits into Vault A
        vm.prank(alice);
        (uint256 sharesA,,) = vaultA.deposit(50 ether, 50 ether, alice);

        // Alice migrates via standalone VaultMigrator contract
        vm.prank(alice);
        (uint256 sharesB, uint256 rem0, uint256 rem1) = migrator.migrate(
            address(vaultA),
            address(vaultB),
            sharesA,
            0
        );

        assertGt(sharesB, 0);
        assertEq(vaultA.balanceOf(alice), 0);
        assertEq(vaultB.balanceOf(alice), sharesB);

        // Assert no stranded tokens in migrator
        assertEq(IERC20(Currency.unwrap(currency0)).balanceOf(address(migrator)), 0);
        assertEq(IERC20(Currency.unwrap(currency1)).balanceOf(address(migrator)), 0);
    }
}
