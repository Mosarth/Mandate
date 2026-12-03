// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {HookMiner} from "@uniswap/v4-periphery/test/shared/HookMiner.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolSwapTest} from "v4-core/test/PoolSwapTest.sol";
import {SwapRouterNoChecks} from "v4-core/test/SwapRouterNoChecks.sol";
import {PoolModifyLiquidityTest} from "v4-core/test/PoolModifyLiquidityTest.sol";
import {PoolModifyLiquidityTestNoChecks} from "v4-core/test/PoolModifyLiquidityTestNoChecks.sol";
import {PoolDonateTest} from "v4-core/test/PoolDonateTest.sol";
import {PoolTakeTest} from "v4-core/test/PoolTakeTest.sol";
import {PoolClaimsTest} from "v4-core/test/PoolClaimsTest.sol";
import {PoolNestedActionsTest} from "v4-core/test/PoolNestedActionsTest.sol";
import {ActionsRouter} from "v4-core/test/ActionsRouter.sol";

import {MandateHook} from "../../src/MandateHook.sol";

abstract contract MandateForkTestBase is Test, Deployers {
    using PoolIdLibrary for PoolKey;

    address public constant UNICHAIN_POOL_MANAGER = 0x00B036B58a818B1BC34d502D3fE730Db729e62AC;
    address public constant UNICHAIN_USDC = 0x31d0220469e10c4E71834a79b1f276d740d3768F;
    address public constant UNICHAIN_WETH = 0x4200000000000000000000000000000000000006;
    uint256 public constant PINNED_BLOCK = 68142000;

    MandateHook internal hook;

    function deployFreshManager() internal override {
        manager = IPoolManager(UNICHAIN_POOL_MANAGER);
    }

    function initForkAndRouters() internal {
        vm.createSelectFork("unichain_sepolia", PINNED_BLOCK);
        manager = IPoolManager(UNICHAIN_POOL_MANAGER);

        // Deploy test routers pointing to the real Unichain Sepolia PoolManager
        swapRouter = new PoolSwapTest(manager);
        swapRouterNoChecks = new SwapRouterNoChecks(manager);
        modifyLiquidityRouter = new PoolModifyLiquidityTest(manager);
        modifyLiquidityNoChecks = new PoolModifyLiquidityTestNoChecks(manager);
        donateRouter = new PoolDonateTest(manager);
        takeRouter = new PoolTakeTest(manager);
        claimsRouter = new PoolClaimsTest(manager);
        nestedActionRouter = new PoolNestedActionsTest(manager);
        feeController = makeAddr("feeController");
        actionsRouter = new ActionsRouter(manager);

        // Real verified tokens: USDC (currency0) and WETH (currency1)
        currency0 = Currency.wrap(UNICHAIN_USDC);
        currency1 = Currency.wrap(UNICHAIN_WETH);

        // Fund test contract address(this) with generous balance
        deal(UNICHAIN_USDC, address(this), 10_000_000 ether);
        deal(UNICHAIN_WETH, address(this), 10_000_000 ether);

        IERC20(UNICHAIN_USDC).approve(address(modifyLiquidityRouter), type(uint256).max);
        IERC20(UNICHAIN_WETH).approve(address(modifyLiquidityRouter), type(uint256).max);
        IERC20(UNICHAIN_USDC).approve(address(swapRouter), type(uint256).max);
        IERC20(UNICHAIN_WETH).approve(address(swapRouter), type(uint256).max);
    }

    function deployMandateHook(address hookAdmin) internal returns (MandateHook deployedHook) {
        uint160 flags = uint160(
            Hooks.AFTER_INITIALIZE_FLAG |
            Hooks.BEFORE_ADD_LIQUIDITY_FLAG |
            Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG |
            Hooks.BEFORE_SWAP_FLAG
        );

        bytes memory constructorArgs = abi.encode(manager, hookAdmin);
        (address hookAddress, bytes32 salt) = HookMiner.find(
            address(this),
            flags,
            type(MandateHook).creationCode,
            constructorArgs
        );

        deployedHook = new MandateHook{salt: salt}(manager, hookAdmin);
        require(address(deployedHook) == hookAddress, "Hook address mismatch");
    }

    function fundAndApprove(address user, uint256 amount0, uint256 amount1, address spender) internal {
        deal(UNICHAIN_USDC, user, amount0);
        deal(UNICHAIN_WETH, user, amount1);

        vm.startPrank(user);
        if (spender != address(0)) {
            IERC20(UNICHAIN_USDC).approve(spender, type(uint256).max);
            IERC20(UNICHAIN_WETH).approve(spender, type(uint256).max);
        }
        IERC20(UNICHAIN_USDC).approve(address(manager), type(uint256).max);
        IERC20(UNICHAIN_WETH).approve(address(manager), type(uint256).max);
        if (address(modifyLiquidityRouter) != address(0)) {
            IERC20(UNICHAIN_USDC).approve(address(modifyLiquidityRouter), type(uint256).max);
            IERC20(UNICHAIN_WETH).approve(address(modifyLiquidityRouter), type(uint256).max);
        }
        if (address(swapRouter) != address(0)) {
            IERC20(UNICHAIN_USDC).approve(address(swapRouter), type(uint256).max);
            IERC20(UNICHAIN_WETH).approve(address(swapRouter), type(uint256).max);
        }
        vm.stopPrank();
    }
}
