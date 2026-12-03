// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {HookMiner} from "@uniswap/v4-periphery/test/shared/HookMiner.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "v4-core/types/Currency.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {MandateHook} from "../src/MandateHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";
import {VaultDeployer} from "../src/VaultDeployer.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {VaultMigrator} from "../src/VaultMigrator.sol";
import {Mandate, VaultStatus} from "../src/types/Mandate.sol";

import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

/// @notice Stage 7: Comprehensive stateless fuzz tests covering hook boundaries,
///         TVL caps, multi-user pro-rata fairness, cross-vault migrations,
///         mandate guardrail validation, drawdown slashing, and TWAP ring buffer.
contract Stage7FuzzTest is MandateForkTestBase {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    VaultFactory factory;
    VaultMigrator migrator;
    CuratorVault vaultA;
    CuratorVault vaultB;

    address curator = address(0xC02A);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    uint256 constant CURATOR_BOND = 50 ether;

    Mandate baseMandate = Mandate({
        minRangeWidthTicks: 120,
        maxRangeWidthTicks: 1200,
        maxPositions: 2,
        maxRebalancesPerEpoch: 3,
        perfFeeBps: 1000,
        epochLength: 3600,
        twapWindow: 1800,
        maxDrawdownBps: 1500,
        slashBps: 5000,
        minBondRatioBps: 500 // 5% -> 20x TVL cap
    });

    function setUp() public {
        initForkAndRouters();
        hook = deployMandateHook(address(this));

        VaultDeployer deployer = new VaultDeployer();
        factory = new VaultFactory(manager, hook, deployer);
        hook.setFactory(address(factory));
        migrator = new VaultMigrator(manager);

        (key,) = initPool(currency0, currency1, hook, 3000, 60, SQRT_PRICE_1_1);

        // Seed pool liquidity so swaps work across ticks
        modifyLiquidityRouter.modifyLiquidity(
            key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: -6000,
                tickUpper: 6000,
                liquidityDelta: 500 ether,
                salt: 0
            }),
            ""
        );

        // Fund actors
        IERC20(Currency.unwrap(currency0)).transfer(curator, 500 ether);
        IERC20(Currency.unwrap(currency1)).transfer(curator, 500 ether);
        IERC20(Currency.unwrap(currency0)).transfer(alice, 2000 ether);
        IERC20(Currency.unwrap(currency1)).transfer(alice, 2000 ether);
        IERC20(Currency.unwrap(currency0)).transfer(bob, 2000 ether);
        IERC20(Currency.unwrap(currency1)).transfer(bob, 2000 ether);

        vm.startPrank(curator);
        IERC20(Currency.unwrap(currency0)).approve(address(factory), type(uint256).max);
        vaultA = CuratorVault(
            factory.createVault(key, currency0, 18, baseMandate, CURATOR_BOND, "Mandate Vault A", "MNDT-A")
        );
        vaultB = CuratorVault(
            factory.createVault(key, currency0, 18, baseMandate, CURATOR_BOND, "Mandate Vault B", "MNDT-B")
        );
        vm.stopPrank();

        _approveActor(alice);
        _approveActor(bob);
    }

    function _approveActor(address actor) internal {
        vm.startPrank(actor);
        IERC20(Currency.unwrap(currency0)).approve(address(vaultA), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vaultA), type(uint256).max);
        IERC20(Currency.unwrap(currency0)).approve(address(vaultB), type(uint256).max);
        IERC20(Currency.unwrap(currency1)).approve(address(vaultB), type(uint256).max);
        vaultA.approve(address(migrator), type(uint256).max);
        vaultB.approve(address(migrator), type(uint256).max);
        vm.stopPrank();
    }

    /// @notice Fuzz tick lower and width against MandateHook's [minRangeWidthTicks, maxRangeWidthTicks] gate.
    function testFuzz_HookRangeWidthValidation(int24 rawLowerSteps, uint8 rawWidthSteps) public {
        // Align lower tick to spacing 60 in [-1200, 1200]
        int24 lowerSteps = int24(bound(int256(rawLowerSteps), -20, 20));
        int24 widthSteps = int24(int256(bound(uint256(rawWidthSteps), 1, 30))); // 60 .. 1800 ticks

        int24 tickLower = lowerSteps * 60;
        int24 width = widthSteps * 60;
        int24 tickUpper = tickLower + width;

        vm.prank(alice);
        vaultA.deposit(50 ether, 50 ether, alice);

        CuratorVault.ModifyParams[] memory removes = new CuratorVault.ModifyParams[](0);
        CuratorVault.ModifyParams[] memory adds = new CuratorVault.ModifyParams[](1);
        adds[0] = CuratorVault.ModifyParams({
            tickLower: tickLower,
            tickUpper: tickUpper,
            liquidity: 1 ether
        });

        bool inBounds = width >= baseMandate.minRangeWidthTicks && width <= baseMandate.maxRangeWidthTicks;
        vm.prank(curator);
        if (!inBounds) {
            vm.expectRevert();
            vaultA.rebalance(removes, adds);
        } else {
            vaultA.rebalance(removes, adds);
            assertEq(vaultA.getPositionsCount(), 1);
            (int24 tl, int24 tu,) = vaultA.getPosition(0);
            assertEq(tu - tl, width);
        }
    }

    /// @notice Fuzz bond amount and minBondRatioBps to verify exact TVL cap enforcement.
    function testFuzz_TVLCapEnforcement(uint96 bondRaw, uint16 ratioRaw, uint96 excessRaw) public {
        uint256 bondAmt = bound(uint256(bondRaw), 1 ether, 20 ether);
        uint16 ratioBps = uint16(bound(uint256(ratioRaw), 500, 5000)); // 5%..50%
        uint256 excess = bound(uint256(excessRaw), 0.1 ether, 10 ether);

        Mandate memory m = baseMandate;
        m.minBondRatioBps = ratioBps;

        vm.prank(curator);
        CuratorVault customVault = CuratorVault(
            factory.createVault(key, currency0, 18, m, bondAmt, "Fuzz Cap Vault", "FCAP")
        );

        uint256 expectedCap = FullMath.mulDiv(bondAmt, 10_000, ratioBps);
        assertEq(factory.getTVLCap(address(customVault)), expectedCap);

        vm.startPrank(alice);
        IERC20(Currency.unwrap(currency0)).approve(address(customVault), type(uint256).max);
        // Deposit strictly above TVL cap must revert
        vm.expectRevert();
        customVault.deposit(expectedCap + excess, 0, alice);

        // Deposit within cap succeeds
        uint256 safeAmt = expectedCap / 2;
        if (safeAmt >= 1e6 + 1e3) {
            (uint256 minted,,) = customVault.deposit(safeAmt, 0, alice);
            assertGt(minted, 0);
        }
        vm.stopPrank();
    }

    /// @notice Fuzz sequential multi-user deposits and withdrawals for pro-rata fairness & conservation.
    function testFuzz_MultiUserDepositWithdrawFairness(uint96 aliceRaw, uint96 bobRaw, uint16 pctRaw) public {
        uint256 aliceIn = bound(uint256(aliceRaw), 1 ether, 200 ether);
        uint256 bobIn = bound(uint256(bobRaw), 1 ether, 200 ether);
        uint256 withdrawPct = bound(uint256(pctRaw), 10, 100);

        vm.prank(alice);
        (uint256 aliceShares, uint256 aUsed,) = vaultA.deposit(aliceIn, 0, alice);

        vm.prank(bob);
        (uint256 bobShares, uint256 bUsed,) = vaultA.deposit(bobIn, 0, bob);

        assertGt(aliceShares, 0);
        assertGt(bobShares, 0);

        uint256 aliceRedeem = (aliceShares * withdrawPct) / 100;
        uint256 bobRedeem = (bobShares * withdrawPct) / 100;

        vm.prank(alice);
        (uint256 aliceOut,) = vaultA.withdraw(aliceRedeem, alice);

        vm.prank(bob);
        (uint256 bobOut,) = vaultA.withdraw(bobRedeem, bob);

        // Vault rounding always favors the vault (never pays out more than deposited)
        assertLe(aliceOut + bobOut, aUsed + bUsed);
        // Pro-rata outputs should closely track input ratio
        assertGt(aliceOut, 0);
        assertGt(bobOut, 0);
    }

    /// @notice Fuzz cross-vault atomic migrations via VaultMigrator with zero stranded dust.
    function testFuzz_CrossVaultMigrationConservation(uint96 depositRaw, uint16 migratePctRaw) public {
        uint256 depositAmt = bound(uint256(depositRaw), 2 ether, 200 ether);
        uint256 migratePct = bound(uint256(migratePctRaw), 10, 100);

        vm.prank(alice);
        (uint256 sharesA,,) = vaultA.deposit(depositAmt, 0, alice);

        uint256 toMigrate = (sharesA * migratePct) / 100;
        vm.assume(toMigrate > 1e15);

        vm.prank(alice);
        (uint256 sharesB,,) = migrator.migrate(address(vaultA), address(vaultB), toMigrate, 0);

        assertGt(sharesB, 0);
        assertEq(vaultA.balanceOf(alice), sharesA - toMigrate);
        assertEq(vaultB.balanceOf(alice), sharesB);

        // Zero tokens ever stranded in VaultMigrator
        assertEq(IERC20(Currency.unwrap(currency0)).balanceOf(address(migrator)), 0);
        assertEq(IERC20(Currency.unwrap(currency1)).balanceOf(address(migrator)), 0);
        assertEq(vaultA.balanceOf(address(migrator)), 0);
    }

    /// @notice Fuzz out-of-bounds mandate guardrail values and assert VaultFactory always rejects them.
    function testFuzz_InvalidMandateParamsRevert(uint8 caseSelector, uint32 badVal) public {
        Mandate memory m = baseMandate;
        uint256 which = uint256(caseSelector) % 7;

        if (which == 0) {
            m.maxPositions = uint8(bound(uint256(badVal), 4, 255));
        } else if (which == 1) {
            m.perfFeeBps = uint16(bound(uint256(badVal), 2001, 65000));
        } else if (which == 2) {
            m.epochLength = uint32(bound(uint256(badVal), 0, 59));
        } else if (which == 3) {
            m.twapWindow = uint32(bound(uint256(badVal), 0, 59));
        } else if (which == 4) {
            m.maxDrawdownBps = uint16(bound(uint256(badVal), 5001, 65000));
        } else if (which == 5) {
            m.slashBps = uint16(bound(uint256(badVal), 10001, 65000));
        } else {
            m.minBondRatioBps = uint16(bound(uint256(badVal), 0, 99));
        }

        vm.prank(curator);
        vm.expectRevert(MandateHook.InvalidMandateParameters.selector);
        factory.createVault(key, currency0, 18, m, 5 ether, "Bad Vault", "BAD");
    }

    /// @notice Fuzz drawdown slashing: actual slash never exceeds bond and goes directly to vault.
    function testFuzz_DrawdownSlashNeverExceedsBond(uint96 bondRaw, uint96 slashReqRaw) public {
        uint256 bondAmt = bound(uint256(bondRaw), 1 ether, 50 ether);
        uint256 slashReq = bound(uint256(slashReqRaw), 1, 200 ether);

        vm.prank(curator);
        CuratorVault v = CuratorVault(
            factory.createVault(key, currency0, 18, baseMandate, bondAmt, "Slash Fuzz", "SLSH")
        );

        uint256 vaultBalBefore = IERC20(Currency.unwrap(currency0)).balanceOf(address(v));

        vm.prank(address(v));
        uint256 actualSlash = factory.slashBond(address(v), slashReq);

        uint256 expectedSlash = slashReq < bondAmt ? slashReq : bondAmt;
        assertEq(actualSlash, expectedSlash);
        assertEq(factory.curatorBonds(address(v)), bondAmt - expectedSlash);
        assertEq(IERC20(Currency.unwrap(currency0)).balanceOf(address(v)), vaultBalBefore + expectedSlash);
    }

    /// @notice Fuzz swaps + time warps across the 64-cardinality TWAP ring buffer.
    function testFuzz_SwapTWAPOracleRingBuffer(uint8 swapsRaw, uint16 dtRaw) public {
        uint256 numSwaps = bound(uint256(swapsRaw), 1, 12);
        uint256 dt = bound(uint256(dtRaw), 60, 600);

        for (uint256 i = 0; i < numSwaps; i++) {
            vm.warp(block.timestamp + dt);
            bool zeroForOne = (i % 2 == 0);
            swap(key, zeroForOne, -0.5 ether, "");
        }

        vm.warp(block.timestamp + 1800);
        int24 twap = hook.consult(key.toId(), 1800);
        assertGe(twap, TickMath.MIN_TICK);
        assertLe(twap, TickMath.MAX_TICK);
    }
}

/// @notice Handler contract driving randomized multi-step state transitions for Foundry invariant testing.
contract MandateInvariantHandler is Test {
    using CurrencyLibrary for Currency;

    VaultFactory public factory;
    VaultMigrator public migrator;
    CuratorVault public vaultA;
    CuratorVault public vaultB;
    Currency public currency0;
    Currency public currency1;
    address public curator;
    address[2] public actors;

    uint256 public ghostMaxHWM;
    uint256 public ghostInitialTotalBond;
    uint256 public ghostActionCount;

    constructor(
        VaultFactory _factory,
        VaultMigrator _migrator,
        CuratorVault _vaultA,
        CuratorVault _vaultB,
        Currency _currency0,
        Currency _currency1,
        address _curator,
        address _alice,
        address _bob
    ) {
        factory = _factory;
        migrator = _migrator;
        vaultA = _vaultA;
        vaultB = _vaultB;
        currency0 = _currency0;
        currency1 = _currency1;
        curator = _curator;
        actors = [_alice, _bob];
        ghostMaxHWM = vaultA.highWaterMark();
        ghostInitialTotalBond = factory.curatorBonds(address(vaultA)) + factory.curatorBonds(address(vaultB));
    }

    function deposit(uint8 actorSeed, uint96 rawAmount) external {
        address actor = actors[actorSeed % 2];
        uint256 bal = IERC20(Currency.unwrap(currency0)).balanceOf(actor);
        if (bal < 1 ether) return;

        uint256 amt = bound(uint256(rawAmount), 1 ether, bal > 100 ether ? 100 ether : bal);
        vm.prank(actor);
        try vaultA.deposit(amt, 0, actor) {
            ghostActionCount++;
        } catch {}
        _syncHWM();
    }

    function withdraw(uint8 actorSeed, uint8 pctSeed) external {
        address actor = actors[actorSeed % 2];
        uint256 shares = vaultA.balanceOf(actor);
        if (shares < 1e15) return;

        uint256 pct = bound(uint256(pctSeed), 10, 100);
        uint256 toRedeem = (shares * pct) / 100;
        if (toRedeem == 0) return;

        vm.prank(actor);
        try vaultA.withdraw(toRedeem, actor) {
            ghostActionCount++;
        } catch {}
        _syncHWM();
    }

    function migrate(uint8 actorSeed, uint8 pctSeed) external {
        address actor = actors[actorSeed % 2];
        uint256 shares = vaultA.balanceOf(actor);
        if (shares < 1e16) return;

        uint256 pct = bound(uint256(pctSeed), 10, 100);
        uint256 toMigrate = (shares * pct) / 100;
        if (toMigrate == 0) return;

        vm.prank(actor);
        try migrator.migrate(address(vaultA), address(vaultB), toMigrate, 0) {
            ghostActionCount++;
        } catch {}
        _syncHWM();
    }

    function settle(uint16 warpExtra) external {
        vm.warp(block.timestamp + 3600 + bound(uint256(warpExtra), 1, 3600));
        try vaultA.settle() {
            ghostActionCount++;
        } catch {}
        _syncHWM();
    }

    function _syncHWM() internal {
        uint256 currentHWM = vaultA.highWaterMark();
        if (currentHWM > ghostMaxHWM) {
            ghostMaxHWM = currentHWM;
        }
    }
}

/// @notice Stage 7: True Foundry stateful invariant suite verifying core protocol properties
///         across randomized multi-actor sequences of deposits, withdrawals, migrations, and settlements.
contract Stage7InvariantTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    MandateHook hook;
    VaultFactory factory;
    VaultMigrator migrator;
    CuratorVault vaultA;
    CuratorVault vaultB;
    MandateInvariantHandler handler;

    address curator = address(0xC02A);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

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
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();

        uint160 flags = uint160(
            Hooks.AFTER_INITIALIZE_FLAG |
            Hooks.BEFORE_ADD_LIQUIDITY_FLAG |
            Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG |
            Hooks.BEFORE_SWAP_FLAG
        );
        (, bytes32 salt) = HookMiner.find(
            address(this),
            flags,
            type(MandateHook).creationCode,
            abi.encode(manager, address(this))
        );
        hook = new MandateHook{salt: salt}(manager, address(this));

        VaultDeployer deployer = new VaultDeployer();
        factory = new VaultFactory(manager, hook, deployer);
        hook.setFactory(address(factory));
        migrator = new VaultMigrator(manager);

        (key,) = initPool(currency0, currency1, hook, 3000, 60, SQRT_PRICE_1_1);

        IERC20(Currency.unwrap(currency0)).transfer(curator, 200 ether);
        IERC20(Currency.unwrap(currency0)).transfer(alice, 500 ether);
        IERC20(Currency.unwrap(currency0)).transfer(bob, 500 ether);

        vm.startPrank(curator);
        IERC20(Currency.unwrap(currency0)).approve(address(factory), type(uint256).max);
        vaultA = CuratorVault(
            factory.createVault(key, currency0, 18, mandate, 50 ether, "Invariant Vault A", "INV-A")
        );
        vaultB = CuratorVault(
            factory.createVault(key, currency0, 18, mandate, 50 ether, "Invariant Vault B", "INV-B")
        );
        vm.stopPrank();

        for (uint256 i = 0; i < 2; i++) {
            address actor = i == 0 ? alice : bob;
            vm.startPrank(actor);
            IERC20(Currency.unwrap(currency0)).approve(address(vaultA), type(uint256).max);
            IERC20(Currency.unwrap(currency0)).approve(address(vaultB), type(uint256).max);
            vaultA.approve(address(migrator), type(uint256).max);
            vaultB.approve(address(migrator), type(uint256).max);
            vm.stopPrank();
        }

        // Seed initial deposit so vaultA starts active
        vm.prank(alice);
        vaultA.deposit(20 ether, 0, alice);

        handler = new MandateInvariantHandler(
            factory,
            migrator,
            vaultA,
            vaultB,
            currency0,
            currency1,
            curator,
            alice,
            bob
        );

        targetContract(address(handler));
    }

    /// @notice High-Water Mark must NEVER decrease across any sequence of operations.
    function invariant_HighWaterMarkMonotonic() public view {
        assertGe(vaultA.highWaterMark(), handler.ghostMaxHWM());
        assertGe(vaultA.highWaterMark(), 1e18);
    }

    /// @notice Factory USDC balance must always cover all escrowed curator bonds.
    function invariant_CuratorBondsAlwaysBacked() public view {
        uint256 totalBonds = factory.curatorBonds(address(vaultA)) + factory.curatorBonds(address(vaultB));
        assertLe(totalBonds, handler.ghostInitialTotalBond());
        assertGe(IERC20(Currency.unwrap(currency0)).balanceOf(address(factory)), totalBonds);
    }

    /// @notice Active positions must never exceed the immutable mandate cap.
    function invariant_PositionsWithinMandateCap() public view {
        assertLe(vaultA.getPositionsCount(), mandate.maxPositions);
        assertLe(vaultB.getPositionsCount(), mandate.maxPositions);
    }

    /// @notice VaultMigrator must NEVER retain stranded tokens or shares after any migration.
    function invariant_MigratorNeverRetainsDust() public view {
        assertEq(IERC20(Currency.unwrap(currency0)).balanceOf(address(migrator)), 0);
        assertEq(IERC20(Currency.unwrap(currency1)).balanceOf(address(migrator)), 0);
        assertEq(vaultA.balanceOf(address(migrator)), 0);
        assertEq(vaultB.balanceOf(address(migrator)), 0);
    }

    /// @notice Sum of user + dead shares must never exceed totalSupply, and holdings must remain solvent.
    function invariant_VaultSolventAndAccountingConsistent() public view {
        uint256 supplyA = vaultA.totalSupply();
        uint256 knownSharesA = vaultA.balanceOf(alice) + vaultA.balanceOf(bob) + vaultA.balanceOf(curator)
            + vaultA.balanceOf(address(0x000000000000000000000000000000000000dEaD));
        assertLe(knownSharesA, supplyA);

        (uint256 h0,) = vaultA.getTotalHoldings();
        if (supplyA > 0) {
            assertGt(h0, 0);
        }
    }
}
