// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {MandateForkTestBase} from "./shared/MandateForkTestBase.sol";

contract Stage0Test is MandateForkTestBase {
    function setUp() public {
        initForkAndRouters();
        hook = deployMandateHook(address(this));
    }

    function test_Stage0_HookAddressHasCorrectFlags() public view {
        uint160 flags = uint160(
            Hooks.AFTER_INITIALIZE_FLAG |
            Hooks.BEFORE_ADD_LIQUIDITY_FLAG |
            Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG |
            Hooks.BEFORE_SWAP_FLAG
        );
        assertEq(uint160(address(hook)) & Hooks.ALL_HOOK_MASK, flags);
    }

    function test_Stage0_InitializePoolWithHook() public {
        (key,) = initPool(
            currency0,
            currency1,
            IHooks(address(hook)),
            3000,
            SQRT_PRICE_1_1
        );
        assertEq(address(key.hooks), address(hook));
    }
}
