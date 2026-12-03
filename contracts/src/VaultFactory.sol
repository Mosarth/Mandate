// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "v4-core/types/Currency.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";

import {MandateHook} from "./MandateHook.sol";
import {CuratorVault} from "./CuratorVault.sol";
import {VaultDeployer} from "./VaultDeployer.sol";
import {Mandate, VaultStatus} from "./types/Mandate.sol";

/// @title VaultFactory
/// @notice Deploys CuratorVaults, escrows curator bonds, enforces TVL caps, and handles slashes.
contract VaultFactory is ReentrancyGuard {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    error NotVault();
    error NotCurator();
    error InsufficientBond();
    error TVLCapExceeded();
    error VaultAlreadyClosed();
    error VaultNotClosed();
    error BondLocked();
    error ZeroAddress();

    event VaultCreated(address indexed vault, address indexed curator, PoolId indexed poolId, uint256 bondAmount);
    event BondSlashed(address indexed vault, uint256 slashAmount, uint256 remainingBond);
    event BondWithdrawn(address indexed vault, address indexed curator, uint256 amount);
    event VaultClosed(address indexed vault);

    IPoolManager public immutable poolManager;
    MandateHook public immutable hook;
    VaultDeployer public immutable deployer;

    mapping(address => uint256) public curatorBonds;
    mapping(address => address) public vaultCurators;
    mapping(address => bool) public isVault;
    mapping(address => uint256) public vaultCloseTimestamp;
    address[] public allVaults;

    modifier onlyVault() {
        if (!isVault[msg.sender]) revert NotVault();
        _;
    }

    constructor(IPoolManager _poolManager, MandateHook _hook, VaultDeployer _deployer) {
        poolManager = _poolManager;
        hook = _hook;
        deployer = _deployer;
    }

    function allVaultsLength() external view returns (uint256) {
        return allVaults.length;
    }

    /// @notice Computes maximum TVL allowed for a vault based on escrowed bond and mandate minBondRatio.
    function getTVLCap(address vault) public view returns (uint256) {
        uint256 bond = curatorBonds[vault];
        Mandate memory mandate = hook.getMandate(vault);
        if (mandate.minBondRatioBps == 0) return type(uint256).max;
        return FullMath.mulDiv(bond, 10_000, mandate.minBondRatioBps);
    }

    /// @notice Deploy a new vault with escrowed curator bond and register it in the hook.
    function createVault(
        PoolKey calldata key,
        Currency numeraire,
        uint8 numeraireDecimals,
        Mandate calldata mandate,
        uint256 bondAmount,
        string memory name,
        string memory symbol
    ) external nonReentrant returns (address vault) {
        if (bondAmount == 0) revert InsufficientBond();

        // Deploy new CuratorVault via deployer
        vault = deployer.deployVault(
            poolManager,
            hook,
            key,
            numeraire,
            numeraireDecimals,
            msg.sender,
            address(this),
            name,
            symbol
        );

        // Register vault with hook
        hook.registerVault(key, vault, mandate);

        // Escrow curator bond
        IERC20(Currency.unwrap(numeraire)).transferFrom(msg.sender, address(this), bondAmount);

        curatorBonds[vault] = bondAmount;
        vaultCurators[vault] = msg.sender;
        isVault[vault] = true;
        allVaults.push(vault);

        emit VaultCreated(vault, msg.sender, key.toId(), bondAmount);
    }

    /// @notice Slashes bond directly into the vault on drawdown breach.
    function slashBond(address vault, uint256 slashAmount) external onlyVault nonReentrant returns (uint256 actualSlash) {
        uint256 currentBond = curatorBonds[vault];
        if (currentBond == 0 || slashAmount == 0) return 0;

        actualSlash = slashAmount < currentBond ? slashAmount : currentBond;
        curatorBonds[vault] = currentBond - actualSlash;

        Currency numeraire = CuratorVault(vault).numeraire();
        IERC20(Currency.unwrap(numeraire)).transfer(vault, actualSlash);

        emit BondSlashed(vault, actualSlash, curatorBonds[vault]);
    }

    /// @notice Curator initiates vault closing to unlock bond after two epochs.
    function closeVault(address vault) external {
        if (msg.sender != vaultCurators[vault]) revert NotCurator();
        if (vaultCloseTimestamp[vault] > 0) revert VaultAlreadyClosed();

        vaultCloseTimestamp[vault] = block.timestamp;
        CuratorVault(vault).setWindDown();
        emit VaultClosed(vault);
    }

    /// @notice Withdraw remaining bond after 2 epochs have elapsed since vault closure.
    function withdrawBond(address vault) external nonReentrant {
        address curator = vaultCurators[vault];
        if (msg.sender != curator) revert NotCurator();
        uint256 closeTime = vaultCloseTimestamp[vault];
        if (closeTime == 0) revert VaultNotClosed();

        Mandate memory mandate = hook.getMandate(vault);
        uint256 lockDuration = 2 * uint256(mandate.epochLength);
        if (block.timestamp < closeTime + lockDuration) revert BondLocked();

        uint256 remainingBond = curatorBonds[vault];
        if (remainingBond > 0) {
            curatorBonds[vault] = 0;
            Currency numeraire = CuratorVault(vault).numeraire();
            IERC20(Currency.unwrap(numeraire)).transfer(curator, remainingBond);
            emit BondWithdrawn(vault, curator, remainingBond);
        }
    }
}
