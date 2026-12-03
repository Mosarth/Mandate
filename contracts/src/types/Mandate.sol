// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Vault operational status
enum VaultStatus {
    Inactive,
    Active,
    WindDown
}

/// @notice Immutable risk mandate parameters established at vault creation
struct Mandate {
    int24 minRangeWidthTicks;
    int24 maxRangeWidthTicks;
    uint8 maxPositions;
    uint16 maxRebalancesPerEpoch;
    uint16 perfFeeBps;          // performance fee, max 2000 (20%)
    uint32 epochLength;         // epoch duration in seconds
    uint32 twapWindow;          // TWAP window for valuation
    uint16 maxDrawdownBps;      // maximum drawdown from HWM (100 to 5000)
    uint16 slashBps;            // slash percentage of excess loss (1 to 10000)
    uint16 minBondRatioBps;     // minimum bond ratio in bps (min 100)
}

/// @notice Mutable vault tracking state stored in the hook
struct VaultState {
    VaultStatus status;
    uint32 epochStart;
    uint16 rebalancesThisEpoch;
}
