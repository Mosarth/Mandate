// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Script.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "v4-core/types/Currency.sol";
import {HookMiner} from "@uniswap/v4-periphery/test/shared/HookMiner.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {MandateHook} from "../src/MandateHook.sol";
import {VaultDeployer} from "../src/VaultDeployer.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {VaultMigrator} from "../src/VaultMigrator.sol";
import {CuratorVault} from "../src/CuratorVault.sol";
import {Mandate} from "../src/types/Mandate.sol";

contract DeployAndDemoScript is Script, StdCheats {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    // Official Unichain Sepolia verified addresses
    address public constant UNICHAIN_POOL_MANAGER = 0x00B036B58a818B1BC34d502D3fE730Db729e62AC;
    address public constant UNICHAIN_USDC = 0x31d0220469e10c4E71834a79b1f276d740d3768F; // 6 decimals, numeraire
    address public constant UNICHAIN_WETH = 0x4200000000000000000000000000000000000006; // 18 decimals
    address public constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    uint160 constant TARGET_FLAGS = uint160(
        Hooks.AFTER_INITIALIZE_FLAG |
        Hooks.BEFORE_ADD_LIQUIDITY_FLAG |
        Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG |
        Hooks.BEFORE_SWAP_FLAG
    );

    struct DeploymentState {
        IPoolManager manager;
        Currency currency0;
        Currency currency1;
        uint8 decimals0;
        MandateHook hook;
        VaultFactory factory;
        VaultMigrator migrator;
        PoolKey key;
    }

    function _deployHookAndPeriphery(
        address deployer,
        IPoolManager manager
    ) internal returns (MandateHook hook, VaultFactory factory, VaultMigrator migrator) {
        bytes memory constructorArgs = abi.encode(manager, deployer);
        (address hookAddress, bytes32 salt) = HookMiner.find(
            CREATE2_DEPLOYER,
            TARGET_FLAGS,
            type(MandateHook).creationCode,
            constructorArgs
        );

        if (hookAddress.code.length == 0) {
            bytes memory initCode = abi.encodePacked(type(MandateHook).creationCode, constructorArgs);
            (bool success, ) = CREATE2_DEPLOYER.call(abi.encodePacked(salt, initCode));
            require(success, "CREATE2 deploy failed");
        }
        hook = MandateHook(hookAddress);

        VaultDeployer vaultDeployer = new VaultDeployer();
        factory = new VaultFactory(manager, hook, vaultDeployer);
        hook.setFactory(address(factory));

        address existingMigrator = 0x7d5b0A9854EF266C77e5e8bc911f7c821502dE91;
        if (existingMigrator.code.length > 0) {
            migrator = VaultMigrator(payable(existingMigrator));
        } else {
            migrator = new VaultMigrator(manager);
        }
    }

    function run() external {
        uint256 deployerPrivateKey = vm.envOr("PRIVATE_KEY", uint256(0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80));
        address deployer = vm.addr(deployerPrivateKey);

        vm.startBroadcast(deployerPrivateKey);

        DeploymentState memory state;
        state.manager = IPoolManager(vm.envOr("POOL_MANAGER", UNICHAIN_POOL_MANAGER));

        address token0Addr = vm.envOr("CURRENCY0", UNICHAIN_USDC);
        address token1Addr = vm.envOr("CURRENCY1", UNICHAIN_WETH);
        state.currency0 = Currency.wrap(token0Addr);
        state.currency1 = Currency.wrap(token1Addr);
        state.decimals0 = 6; // USDC numeraire decimals

        (state.hook, state.factory, state.migrator) = _deployHookAndPeriphery(deployer, state.manager);

        state.key = PoolKey({
            currency0: state.currency0,
            currency1: state.currency1,
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(state.hook))
        });

        // Take starting price from environment or default to SQRT_PRICE_1_1
        uint160 startingPrice = uint160(vm.envOr("STARTING_SQRT_PRICE", uint256(79228162514264337593543950336)));
        try state.manager.initialize(state.key, startingPrice) {} catch {
            console.log("Pool already initialized or initialize skipped");
        }

        // Size bond from wallet actual balance to support faucet-sized funds
        uint256 usdcBalance = IERC20(token0Addr).balanceOf(deployer);
        if (usdcBalance == 0) {
            deal(token0Addr, deployer, 1000 * 10 ** state.decimals0);
            usdcBalance = 1000 * 10 ** state.decimals0;
        }
        uint256 bondAmount = usdcBalance >= 20 * 10 ** state.decimals0
            ? (usdcBalance / 10)
            : (usdcBalance >= 2 * 10 ** state.decimals0 ? (usdcBalance / 2) : 1 * 10 ** state.decimals0);

        IERC20(Currency.unwrap(state.currency0)).approve(address(state.factory), type(uint256).max);

        // Vault 1: Conservative
        address vaultConservative = state.factory.createVault(
            state.key,
            state.currency0,
            state.decimals0,
            Mandate({
                minRangeWidthTicks: 120,
                maxRangeWidthTicks: 600,
                maxPositions: 2,
                maxRebalancesPerEpoch: 3,
                perfFeeBps: 1000,
                epochLength: 3600,
                twapWindow: 1800,
                maxDrawdownBps: 800,
                slashBps: 5000,
                minBondRatioBps: 500
            }),
            bondAmount,
            "Mandate Conservative Vault",
            "MNDT-CONS"
        );

        // Vault 2: Dynamic
        address vaultDynamic = state.factory.createVault(
            state.key,
            state.currency0,
            state.decimals0,
            Mandate({
                minRangeWidthTicks: 120,
                maxRangeWidthTicks: 1800,
                maxPositions: 3,
                maxRebalancesPerEpoch: 5,
                perfFeeBps: 1500,
                epochLength: 3600,
                twapWindow: 1800,
                maxDrawdownBps: 1500,
                slashBps: 5000,
                minBondRatioBps: 500
            }),
            bondAmount,
            "Mandate Dynamic Vault",
            "MNDT-DYN"
        );

        vm.stopBroadcast();

        console.log("=== MANDATE UNICHAIN SEPOLIA DEPLOYMENT SUMMARY ===");
        console.log("PoolManager:     ", address(state.manager));
        console.log("Currency0 (USDC):", Currency.unwrap(state.currency0));
        console.log("Currency1 (WETH):", Currency.unwrap(state.currency1));
        console.log("MandateHook:     ", address(state.hook));
        console.log("VaultFactory:    ", address(state.factory));
        console.log("VaultMigrator:   ", address(state.migrator));
        console.log("ConservativeVault:", vaultConservative);
        console.log("DynamicVault:    ", vaultDynamic);
        console.log("Bond per Vault:  ", bondAmount);
        console.log("=================================================");
    }
}
