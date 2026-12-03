// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "v4-core/types/Currency.sol";
import {TransientStateLibrary} from "v4-core/libraries/TransientStateLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {FixedPoint96} from "v4-core/libraries/FixedPoint96.sol";

import {MandateHook} from "./MandateHook.sol";
import {VaultFactory} from "./VaultFactory.sol";
import {Mandate, VaultStatus} from "./types/Mandate.sol";
import {LiquidityAmounts} from "./libraries/LiquidityAmounts.sol";

/// @title CuratorVault
/// @notice Uniswap v4 curated LP vault with ERC-20 shares, High-Water Mark fees, drawdown slash, and mandate enforcement.
contract CuratorVault is ERC20, ReentrancyGuard, IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;
    using TransientStateLibrary for IPoolManager;

    // Custom errors
    error OnlyCurator();
    error OnlyPoolManager();
    error OnlyFactory();
    error ZeroAmount();
    error InsufficientShares();
    error ExceedsMaxPositions();
    error PositionNotFound();
    error InvalidCallback();
    error BelowMinimumDeposit();
    error SlippageExceeded();
    error VaultInWindDown();
    error VaultNotInWindDown();
    error TVLCapExceeded();
    error EpochNotElapsed(uint256 currentTimestamp, uint256 expectedTimestamp);
    error DifferentPools();
    error DestinationInWindDown();

    // Events
    event Deposit(address indexed sender, address indexed receiver, uint256 amount0, uint256 amount1, uint256 shares);
    event Withdraw(address indexed sender, address indexed receiver, uint256 amount0, uint256 amount1, uint256 shares);
    event Rebalance(uint256 positionsCount, uint256 totalNAV);
    event PositionAdded(int24 tickLower, int24 tickUpper, uint128 liquidity);
    event PositionRemoved(int24 tickLower, int24 tickUpper, uint128 liquidity);
    event Settle(uint256 indexed timestamp, uint256 prePrice, uint256 newHWM, uint256 feeShares, uint256 feeValue);
    event ExitFeePaid(address indexed follower, address indexed curator, uint256 feeShares);
    event DrawdownBreached(uint256 currentPrice, uint256 hwm, uint256 drawdownBps, uint256 slashAmount);
    event VaultWoundDown(uint256 positionsClosed);
    event Migrated(
        address indexed caller,
        address indexed fromVault,
        address indexed toVault,
        uint256 sharesMigrated,
        uint256 sharesReceived,
        uint256 remainder0,
        uint256 remainder1
    );

    struct RangePosition {
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
    }

    struct ModifyParams {
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
    }

    enum CallbackAction {
        Rebalance,
        WithdrawLiquidity
    }

    uint256 public constant MIN_FIRST_DEPOSIT = 1000;
    uint256 public constant DEAD_SHARES = 1000;

    IPoolManager public immutable poolManager;
    MandateHook public immutable hook;
    PoolKey public poolKey;
    Currency public immutable currency0;
    Currency public immutable currency1;
    Currency public immutable numeraire;
    uint8 public immutable numeraireDecimals;
    address public curator;
    address public factory;

    uint256 public highWaterMark;
    uint256 public lastSettle;
    VaultStatus public status;

    RangePosition[] public positions;

    modifier onlyCurator() {
        if (msg.sender != curator) revert OnlyCurator();
        _;
    }

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        _;
    }

    constructor(
        IPoolManager _poolManager,
        MandateHook _hook,
        PoolKey memory _poolKey,
        Currency _numeraire,
        uint8 _numeraireDecimals,
        address _curator,
        address _factory,
        string memory _name,
        string memory _symbol
    ) ERC20(_name, _symbol) {
        poolManager = _poolManager;
        hook = _hook;
        poolKey = _poolKey;
        currency0 = _poolKey.currency0;
        currency1 = _poolKey.currency1;
        numeraire = _numeraire;
        numeraireDecimals = _numeraireDecimals;
        curator = _curator;
        factory = _factory;
        highWaterMark = 1e18;
        lastSettle = block.timestamp;
        status = VaultStatus.Active;
    }

    function getPositionsCount() external view returns (uint256) {
        return positions.length;
    }

    function getPosition(uint256 index) external view returns (int24 tickLower, int24 tickUpper, uint128 liquidity) {
        RangePosition memory pos = positions[index];
        return (pos.tickLower, pos.tickUpper, pos.liquidity);
    }

    // --- Deposit & Withdraw ---

    /// @notice Proportional deposit into vault holdings.
    function deposit(
        uint256 amount0Max,
        uint256 amount1Max,
        address receiver
    ) external nonReentrant returns (uint256 shares, uint256 amount0Used, uint256 amount1Used) {
        if (status == VaultStatus.WindDown) revert VaultInWindDown();
        if (amount0Max == 0 && amount1Max == 0) revert ZeroAmount();

        uint256 total = totalSupply();

        if (total == 0) {
            uint256 initialValue = _calculateInitialValue(amount0Max, amount1Max);
            uint256 normalizedShares = initialValue * (10 ** (18 - numeraireDecimals));
            if (normalizedShares < MIN_FIRST_DEPOSIT + DEAD_SHARES) revert BelowMinimumDeposit();

            // Dead shares burn to prevent inflation attack
            _mint(address(0x000000000000000000000000000000000000dEaD), DEAD_SHARES);
            shares = normalizedShares - DEAD_SHARES;
            _mint(receiver, shares);

            amount0Used = amount0Max;
            amount1Used = amount1Max;
            highWaterMark = 1e18;
            lastSettle = block.timestamp;
        } else {
            (uint256 total0, uint256 total1) = getTotalHoldings();
            if (total0 == 0 && total1 == 0) revert ZeroAmount();

            if (total0 > 0 && total1 > 0) {
                uint256 share0 = FullMath.mulDiv(amount0Max, total, total0);
                uint256 share1 = FullMath.mulDiv(amount1Max, total, total1);
                shares = share0 < share1 ? share0 : share1;
                if (shares == 0) revert ZeroAmount();

                amount0Used = FullMath.mulDivRoundingUp(shares, total0, total);
                amount1Used = FullMath.mulDivRoundingUp(shares, total1, total);
            } else if (total0 > 0) {
                shares = FullMath.mulDiv(amount0Max, total, total0);
                if (shares == 0) revert ZeroAmount();
                amount0Used = FullMath.mulDivRoundingUp(shares, total0, total);
                amount1Used = 0;
            } else {
                shares = FullMath.mulDiv(amount1Max, total, total1);
                if (shares == 0) revert ZeroAmount();
                amount0Used = 0;
                amount1Used = FullMath.mulDivRoundingUp(shares, total1, total);
            }

            if (amount0Used > amount0Max || amount1Used > amount1Max) revert SlippageExceeded();
            _mint(receiver, shares);
        }

        // Pull used tokens from user
        if (amount0Used > 0) {
            IERC20(Currency.unwrap(currency0)).transferFrom(msg.sender, address(this), amount0Used);
        }
        if (amount1Used > 0) {
            IERC20(Currency.unwrap(currency1)).transferFrom(msg.sender, address(this), amount1Used);
        }

        // TVL Cap Check
        if (factory != address(0)) {
            try VaultFactory(factory).getTVLCap(address(this)) returns (uint256 maxTVL) {
                uint256 currentNAV = NAV();
                if (currentNAV > maxTVL) revert TVLCapExceeded();
            } catch {}
        }

        emit Deposit(msg.sender, receiver, amount0Used, amount1Used, shares);
    }

    function _withdrawInternal(
        uint256 shares,
        address receiver
    ) internal returns (uint256 amount0Out, uint256 amount1Out) {
        if (shares == 0) revert ZeroAmount();
        if (shares > balanceOf(msg.sender)) revert InsufficientShares();

        // Calculate exit performance fee if current share price > highWaterMark (zero in wind-down)
        uint256 p = sharePrice();
        uint256 feeShares = 0;
        if (status != VaultStatus.WindDown && p > highWaterMark) {
            uint16 perfFeeBps = hook.getMandate(address(this)).perfFeeBps;
            uint256 profitPerShare = p - highWaterMark;
            uint256 feePerShare = FullMath.mulDiv(profitPerShare, perfFeeBps, 10_000);
            feeShares = FullMath.mulDiv(shares, feePerShare, p);
        }

        if (feeShares > 0) {
            _transfer(msg.sender, curator, feeShares);
            emit ExitFeePaid(msg.sender, curator, feeShares);
        }

        uint256 exitShares = shares - feeShares;
        uint256 total = totalSupply();

        // If there are active positions, remove proportional liquidity to idle
        if (positions.length > 0) {
            poolManager.unlock(abi.encode(CallbackAction.WithdrawLiquidity, abi.encode(exitShares, total)));
        }

        // Pro-rata distribution from idle tokens
        amount0Out = FullMath.mulDiv(currency0.balanceOfSelf(), exitShares, total);
        amount1Out = FullMath.mulDiv(currency1.balanceOfSelf(), exitShares, total);

        _burn(msg.sender, exitShares);

        if (amount0Out > 0) {
            currency0.transfer(receiver, amount0Out);
        }
        if (amount1Out > 0) {
            currency1.transfer(receiver, amount1Out);
        }

        emit Withdraw(msg.sender, receiver, amount0Out, amount1Out, exitShares);
    }

    /// @notice Proportional in-kind exit with High-Water Mark exit fee deduction.
    function withdraw(
        uint256 shares,
        address receiver
    ) external nonReentrant returns (uint256 amount0Out, uint256 amount1Out) {
        return _withdrawInternal(shares, receiver);
    }

    function poolId() public view returns (PoolId) {
        return poolKey.toId();
    }

    /// @notice Atomic cross-vault migration from this vault to a destination vault on the same pool.
    function migrate(
        address toVault,
        uint256 shares,
        uint256 minSharesOut
    ) external nonReentrant returns (uint256 sharesReceived, uint256 remainder0, uint256 remainder1) {
        if (CuratorVault(toVault).status() == VaultStatus.WindDown) revert DestinationInWindDown();
        if (PoolId.unwrap(poolKey.toId()) != PoolId.unwrap(CuratorVault(toVault).poolId())) {
            revert DifferentPools();
        }

        (uint256 amount0Out, uint256 amount1Out) = _withdrawInternal(shares, address(this));

        // Approve and deposit into toVault
        if (amount0Out > 0) {
            IERC20(Currency.unwrap(currency0)).approve(toVault, amount0Out);
        }
        if (amount1Out > 0) {
            IERC20(Currency.unwrap(currency1)).approve(toVault, amount1Out);
        }

        uint256 amount0Used;
        uint256 amount1Used;
        (sharesReceived, amount0Used, amount1Used) = CuratorVault(toVault).deposit(amount0Out, amount1Out, msg.sender);

        if (sharesReceived < minSharesOut) revert SlippageExceeded();

        remainder0 = amount0Out > amount0Used ? amount0Out - amount0Used : 0;
        remainder1 = amount1Out > amount1Used ? amount1Out - amount1Used : 0;

        if (remainder0 > 0) {
            currency0.transfer(msg.sender, remainder0);
        }
        if (remainder1 > 0) {
            currency1.transfer(msg.sender, remainder1);
        }

        emit Migrated(msg.sender, address(this), toVault, shares, sharesReceived, remainder0, remainder1);
    }

    // --- Performance Fee Settlement & Drawdown Slash ---

    /// @notice Permissionless settlement of performance fee at epoch boundary, or drawdown slash.
    function settle() external nonReentrant returns (uint256 feeShares, uint256 newHWM) {
        uint32 epochLength = hook.getMandate(address(this)).epochLength;
        if (block.timestamp < lastSettle + epochLength) {
            revert EpochNotElapsed(block.timestamp, lastSettle + epochLength);
        }

        uint256 total = totalSupply();
        if (total == 0) {
            lastSettle = block.timestamp;
            return (0, highWaterMark);
        }

        uint256 p = sharePrice();
        uint256 nav18 = NAV() * (10 ** (18 - numeraireDecimals));
        Mandate memory mandate = hook.getMandate(address(this));

        if (p > highWaterMark) {
            uint256 profitPerShare = p - highWaterMark;
            uint256 profit = FullMath.mulDiv(profitPerShare, total, 1e18);
            uint256 feeValue = FullMath.mulDiv(profit, mandate.perfFeeBps, 10_000);

            if (nav18 > feeValue) {
                feeShares = FullMath.mulDiv(total, feeValue, nav18 - feeValue);
            }

            if (feeShares > 0) {
                _mint(curator, feeShares);
            }

            uint256 newTotal = total + feeShares;
            uint256 postFeePrice = FullMath.mulDiv(nav18, 1e18, newTotal);
            if (postFeePrice > highWaterMark) {
                highWaterMark = postFeePrice;
            }

            emit Settle(block.timestamp, p, highWaterMark, feeShares, feeValue);
        } else {
            // Drawdown check
            uint256 drawdownBps = FullMath.mulDiv(highWaterMark - p, 10_000, highWaterMark);
            if (drawdownBps > mandate.maxDrawdownBps && status != VaultStatus.WindDown) {
                // Drawdown breached! Set WindDown
                status = VaultStatus.WindDown;
                hook.setWindDown(address(this));

                // Excess loss and slash calculation
                uint256 excessDrawdownBps = drawdownBps - mandate.maxDrawdownBps;
                uint256 excessLoss = FullMath.mulDiv(nav18, excessDrawdownBps, 10_000);
                uint256 slashAmount = FullMath.mulDiv(excessLoss, mandate.slashBps, 10_000);

                uint256 actualSlash = 0;
                if (factory != address(0)) {
                    try VaultFactory(factory).slashBond(address(this), slashAmount) returns (uint256 slashed) {
                        actualSlash = slashed;
                    } catch {}
                }

                emit DrawdownBreached(p, highWaterMark, drawdownBps, actualSlash);
            }
            emit Settle(block.timestamp, p, highWaterMark, 0, 0);
        }

        lastSettle = block.timestamp;
        return (feeShares, highWaterMark);
    }

    /// @notice Puts the vault into wind-down mode. Callable by factory or curator.
    function setWindDown() external {
        if (msg.sender != factory && msg.sender != curator) revert OnlyCurator();
        status = VaultStatus.WindDown;
        hook.setWindDown(address(this));
    }

    /// @notice Permissionless wind-down: pulls 100% of remaining positions to idle tokens for in-kind follower exits.
    function windDown() external nonReentrant {
        if (status != VaultStatus.WindDown) revert VaultNotInWindDown();
        uint256 total = totalSupply();
        if (positions.length > 0 && total > 0) {
            poolManager.unlock(abi.encode(CallbackAction.WithdrawLiquidity, abi.encode(total, total)));
        }
        emit VaultWoundDown(positions.length);
    }

    // --- Rebalance (Curator Only) ---

    /// @notice Rebalance vault positions within mandate constraints.
    function rebalance(
        ModifyParams[] calldata removes,
        ModifyParams[] calldata adds
    ) external nonReentrant onlyCurator {
        if (status == VaultStatus.WindDown) revert VaultInWindDown();
        poolManager.unlock(abi.encode(CallbackAction.Rebalance, abi.encode(removes, adds)));
        emit Rebalance(positions.length, NAV());
    }

    // --- Unlock Callback ---

    function unlockCallback(bytes calldata data) external override onlyPoolManager returns (bytes memory) {
        (CallbackAction action, bytes memory payload) = abi.decode(data, (CallbackAction, bytes));

        if (action == CallbackAction.Rebalance) {
            (ModifyParams[] memory removes, ModifyParams[] memory adds) = abi.decode(payload, (ModifyParams[], ModifyParams[]));
            _handleRebalance(removes, adds);
        } else if (action == CallbackAction.WithdrawLiquidity) {
            (uint256 shares, uint256 total) = abi.decode(payload, (uint256, uint256));
            _handleWithdrawLiquidity(shares, total);
        } else {
            revert InvalidCallback();
        }

        _settleDeltas();
        return "";
    }

    function _handleRebalance(ModifyParams[] memory removes, ModifyParams[] memory adds) internal {
        for (uint256 i = 0; i < positions.length; i++) {
            poolManager.modifyLiquidity(
                poolKey,
                IPoolManager.ModifyLiquidityParams({
                    tickLower: positions[i].tickLower,
                    tickUpper: positions[i].tickUpper,
                    liquidityDelta: 0,
                    salt: 0
                }),
                ""
            );
        }

        for (uint256 i = 0; i < removes.length; i++) {
            _removePositionLiquidity(removes[i].tickLower, removes[i].tickUpper, removes[i].liquidity);
        }

        for (uint256 i = 0; i < adds.length; i++) {
            _addPositionLiquidity(adds[i].tickLower, adds[i].tickUpper, adds[i].liquidity);
        }

        Mandate memory mandate = hook.getMandate(address(this));
        if (positions.length > mandate.maxPositions || positions.length > 3) {
            revert ExceedsMaxPositions();
        }
    }

    function _handleWithdrawLiquidity(uint256 shares, uint256 total) internal {
        for (uint256 i = positions.length; i > 0; i--) {
            uint256 idx = i - 1;
            uint128 liqToRemove = uint128(FullMath.mulDiv(positions[idx].liquidity, shares, total));
            if (liqToRemove > 0) {
                poolManager.modifyLiquidity(
                    poolKey,
                    IPoolManager.ModifyLiquidityParams({
                        tickLower: positions[idx].tickLower,
                        tickUpper: positions[idx].tickUpper,
                        liquidityDelta: -int256(uint256(liqToRemove)),
                        salt: 0
                    }),
                    ""
                );
                positions[idx].liquidity -= liqToRemove;
                if (positions[idx].liquidity == 0) {
                    positions[idx] = positions[positions.length - 1];
                    positions.pop();
                }
            }
        }
    }

    function _removePositionLiquidity(int24 tickLower, int24 tickUpper, uint128 liquidity) internal {
        for (uint256 i = 0; i < positions.length; i++) {
            if (positions[i].tickLower == tickLower && positions[i].tickUpper == tickUpper) {
                if (liquidity > positions[i].liquidity) revert ZeroAmount();

                poolManager.modifyLiquidity(
                    poolKey,
                    IPoolManager.ModifyLiquidityParams({
                        tickLower: tickLower,
                        tickUpper: tickUpper,
                        liquidityDelta: -int256(uint256(liquidity)),
                        salt: 0
                    }),
                    ""
                );

                positions[i].liquidity -= liquidity;
                emit PositionRemoved(tickLower, tickUpper, liquidity);

                if (positions[i].liquidity == 0) {
                    positions[i] = positions[positions.length - 1];
                    positions.pop();
                }
                return;
            }
        }
        revert PositionNotFound();
    }

    function _addPositionLiquidity(int24 tickLower, int24 tickUpper, uint128 liquidity) internal {
        poolManager.modifyLiquidity(
            poolKey,
            IPoolManager.ModifyLiquidityParams({
                tickLower: tickLower,
                tickUpper: tickUpper,
                liquidityDelta: int256(uint256(liquidity)),
                salt: 0
            }),
            ""
        );

        for (uint256 i = 0; i < positions.length; i++) {
            if (positions[i].tickLower == tickLower && positions[i].tickUpper == tickUpper) {
                positions[i].liquidity += liquidity;
                emit PositionAdded(tickLower, tickUpper, liquidity);
                return;
            }
        }

        positions.push(RangePosition({
            tickLower: tickLower,
            tickUpper: tickUpper,
            liquidity: liquidity
        }));
        emit PositionAdded(tickLower, tickUpper, liquidity);
    }

    function _settleDeltas() internal {
        int256 delta0 = poolManager.currencyDelta(address(this), currency0);
        if (delta0 < 0) {
            poolManager.sync(currency0);
            currency0.transfer(address(poolManager), uint256(-delta0));
            poolManager.settle();
        } else if (delta0 > 0) {
            poolManager.take(currency0, address(this), uint256(delta0));
        }

        int256 delta1 = poolManager.currencyDelta(address(this), currency1);
        if (delta1 < 0) {
            poolManager.sync(currency1);
            currency1.transfer(address(poolManager), uint256(-delta1));
            poolManager.settle();
        } else if (delta1 > 0) {
            poolManager.take(currency1, address(this), uint256(delta1));
        }
    }

    // --- Holdings & Valuation (NAV) ---

    /// @notice Returns current total vault holdings (idle balances + active range positions)
    function getTotalHoldings() public view returns (uint256 total0, uint256 total1) {
        total0 = currency0.balanceOfSelf();
        total1 = currency1.balanceOfSelf();

        if (positions.length > 0) {
            uint32 twapWindow = hook.getMandate(address(this)).twapWindow;
            int24 twapTick = hook.consult(poolKey.toId(), twapWindow);
            uint160 twapSqrtPriceX96 = hook.getSqrtPriceAtTick(twapTick);

            for (uint256 i = 0; i < positions.length; i++) {
                uint160 sqrtLower = hook.getSqrtPriceAtTick(positions[i].tickLower);
                uint160 sqrtUpper = hook.getSqrtPriceAtTick(positions[i].tickUpper);

                (uint256 p0, uint256 p1) = LiquidityAmounts.getAmountsForLiquidity(
                    twapSqrtPriceX96,
                    sqrtLower,
                    sqrtUpper,
                    positions[i].liquidity
                );
                total0 += p0;
                total1 += p1;
            }
        }
    }

    /// @notice Total Net Asset Value computed in numeraire at TWAP fair-value price
    function NAV() public view returns (uint256 totalNAV) {
        (uint256 total0, uint256 total1) = getTotalHoldings();
        uint32 twapWindow = hook.getMandate(address(this)).twapWindow;
        int24 twapTick = hook.consult(poolKey.toId(), twapWindow);
        uint160 twapSqrtPriceX96 = hook.getSqrtPriceAtTick(twapTick);

        if (numeraire == currency0) {
            uint256 token1InToken0 = FullMath.mulDiv(total1, FixedPoint96.Q96, twapSqrtPriceX96);
            token1InToken0 = FullMath.mulDiv(token1InToken0, FixedPoint96.Q96, twapSqrtPriceX96);
            totalNAV = total0 + token1InToken0;
        } else {
            uint256 token0InToken1 = FullMath.mulDiv(total0, twapSqrtPriceX96, FixedPoint96.Q96);
            token0InToken1 = FullMath.mulDiv(token0InToken1, twapSqrtPriceX96, FixedPoint96.Q96);
            totalNAV = total1 + token0InToken1;
        }
    }

    /// @notice Current share price scaled to 1e18
    function sharePrice() public view returns (uint256) {
        uint256 total = totalSupply();
        if (total == 0) return 1e18;
        uint256 normalizedNAV = NAV() * (10 ** (18 - numeraireDecimals));
        return FullMath.mulDiv(normalizedNAV, 1e18, total);
    }

    function _calculateInitialValue(uint256 amount0, uint256 amount1) internal view returns (uint256) {
        uint32 twapWindow = hook.getMandate(address(this)).twapWindow;
        int24 twapTick = hook.consult(poolKey.toId(), twapWindow);
        uint160 twapSqrtPriceX96 = hook.getSqrtPriceAtTick(twapTick);

        if (numeraire == currency0) {
            uint256 token1InToken0 = FullMath.mulDiv(amount1, FixedPoint96.Q96, twapSqrtPriceX96);
            token1InToken0 = FullMath.mulDiv(token1InToken0, FixedPoint96.Q96, twapSqrtPriceX96);
            return amount0 + token1InToken0;
        } else {
            uint256 token0InToken1 = FullMath.mulDiv(amount0, twapSqrtPriceX96, FixedPoint96.Q96);
            token0InToken1 = FullMath.mulDiv(token0InToken1, twapSqrtPriceX96, FixedPoint96.Q96);
            return amount1 + token0InToken1;
        }
    }
}
