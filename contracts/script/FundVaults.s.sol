// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CuratorVault} from "../src/CuratorVault.sol";

contract FundVaultsScript is Script {
    address constant V_CONS = 0x02C69E9D75B4dDBB76337Ba7F98face776Dec9ff;
    address constant V_DYN = 0xae68C9141586bE8549A97f15f5BD30e0F5137C99;
    address constant USDC = 0x31d0220469e10c4E71834a79b1f276d740d3768F; // 6 decimals
    address constant WETH = 0x4200000000000000000000000000000000000006; // 18 decimals

    function run() external {
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPrivateKey);

        vm.startBroadcast(deployerPrivateKey);

        // Approve and deposit initial liquidity (USDC numeraire) into vaults (1 USDC each)
        IERC20(USDC).approve(V_CONS, type(uint256).max);
        CuratorVault(V_CONS).deposit(1 * 10 ** 6, 0, deployer);

        IERC20(USDC).approve(V_DYN, type(uint256).max);
        CuratorVault(V_DYN).deposit(1 * 10 ** 6, 0, deployer);

        vm.stopBroadcast();

        console.log("Conservative Vault Total Supply:", CuratorVault(V_CONS).totalSupply());
        console.log("Conservative Vault NAV:", CuratorVault(V_CONS).NAV());
        console.log("Dynamic Vault Total Supply:", CuratorVault(V_DYN).totalSupply());
        console.log("Dynamic Vault NAV:", CuratorVault(V_DYN).NAV());
    }
}
