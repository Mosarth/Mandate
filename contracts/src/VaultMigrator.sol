// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "v4-core/types/Currency.sol";

import {CuratorVault} from "./CuratorVault.sol";
import {VaultStatus} from "./types/Mandate.sol";

/// @title VaultMigrator
/// @notice Atomic cross-vault migration contract with flash accounting and remainder refund.
contract VaultMigrator is ReentrancyGuard {
    using CurrencyLibrary for Currency;

    error DifferentPools();
    error DestinationInWindDown();
    error SlippageExceeded();
    error ZeroShares();

    event Migrated(
        address indexed caller,
        address indexed fromVault,
        address indexed toVault,
        uint256 sharesMigrated,
        uint256 sharesReceived,
        uint256 remainder0,
        uint256 remainder1
    );

    IPoolManager public immutable poolManager;

    constructor(IPoolManager _poolManager) {
        poolManager = _poolManager;
    }

    /// @notice Migrates shares from fromVault to toVault atomically in a single transaction.
    function migrate(
        address fromVault,
        address toVault,
        uint256 shares,
        uint256 minSharesOut
    ) external nonReentrant returns (uint256 sharesReceived, uint256 remainder0, uint256 remainder1) {
        if (shares == 0) revert ZeroShares();
        if (CuratorVault(toVault).status() == VaultStatus.WindDown) revert DestinationInWindDown();
        if (PoolId.unwrap(CuratorVault(fromVault).poolId()) != PoolId.unwrap(CuratorVault(toVault).poolId())) {
            revert DifferentPools();
        }

        // 1. Pull shares from user
        IERC20(fromVault).transferFrom(msg.sender, address(this), shares);

        // 2. Withdraw proportional underlying from source vault
        // Exit fee (if any) is deducted inside withdraw()
        (uint256 amount0Out, uint256 amount1Out) = CuratorVault(fromVault).withdraw(shares, address(this));

        // 3. Deposit underlying into destination vault
        Currency c0 = CuratorVault(toVault).currency0();
        Currency c1 = CuratorVault(toVault).currency1();

        if (amount0Out > 0) {
            IERC20(Currency.unwrap(c0)).approve(toVault, amount0Out);
        }
        if (amount1Out > 0) {
            IERC20(Currency.unwrap(c1)).approve(toVault, amount1Out);
        }

        uint256 amount0Used;
        uint256 amount1Used;
        (sharesReceived, amount0Used, amount1Used) = CuratorVault(toVault).deposit(amount0Out, amount1Out, msg.sender);

        if (sharesReceived < minSharesOut) revert SlippageExceeded();

        // 4. Refund unmatched remainder tokens to caller
        remainder0 = amount0Out > amount0Used ? amount0Out - amount0Used : 0;
        remainder1 = amount1Out > amount1Used ? amount1Out - amount1Used : 0;

        if (remainder0 > 0) {
            c0.transfer(msg.sender, remainder0);
        }
        if (remainder1 > 0) {
            c1.transfer(msg.sender, remainder1);
        }

        emit Migrated(
            msg.sender,
            fromVault,
            toVault,
            shares,
            sharesReceived,
            remainder0,
            remainder1
        );
    }
}
