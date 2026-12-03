// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";

import {MandateHook} from "./MandateHook.sol";
import {CuratorVault} from "./CuratorVault.sol";

/// @title VaultDeployer
/// @notice External deployer contract to keep VaultFactory under the EIP-170 size limit.
contract VaultDeployer {
    function deployVault(
        IPoolManager poolManager,
        MandateHook hook,
        PoolKey calldata key,
        Currency numeraire,
        uint8 numeraireDecimals,
        address curator,
        address factory,
        string memory name,
        string memory symbol
    ) external returns (address) {
        return address(
            new CuratorVault(
                poolManager,
                hook,
                key,
                numeraire,
                numeraireDecimals,
                curator,
                factory,
                name,
                symbol
            )
        );
    }
}
