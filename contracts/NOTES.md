# Mandate — Stage 0 Notes & Uniswap v4 Reference

## 1. Pinned Hook Flags & Bitmask
MandateHook requests only four hook permissions with no delta-returning flags:
- `afterInitialize`: `1 << 12` = `0x1000` (4096)
- `beforeAddLiquidity`: `1 << 11` = `0x0800` (2048)
- `beforeRemoveLiquidity`: `1 << 9` = `0x0200` (512)
- `beforeSwap`: `1 << 7` = `0x0080` (128)

**Target Flags Mask:**
`uint160(Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG | Hooks.BEFORE_SWAP_FLAG)`
= `0x1A80` (decimal `6784`)

No delta flags (`beforeSwapReturnDelta`, `afterSwapReturnDelta`, `afterAddLiquidityReturnDelta`, `afterRemoveLiquidityReturnDelta`) are enabled. The hook never touches custody or swap pricing, and never modifies swap fees.

## 2. Exact Hook Function Signatures
From `IHooks.sol`:
```solidity
function afterInitialize(
    address sender,
    PoolKey calldata key,
    uint160 sqrtPriceX96,
    int24 tick
) external returns (bytes4);
// Returns: IHooks.afterInitialize.selector

function beforeAddLiquidity(
    address sender,
    PoolKey calldata key,
    IPoolManager.ModifyLiquidityParams calldata params,
    bytes calldata hookData
) external returns (bytes4);
// Returns: IHooks.beforeAddLiquidity.selector

function beforeRemoveLiquidity(
    address sender,
    PoolKey calldata key,
    IPoolManager.ModifyLiquidityParams calldata params,
    bytes calldata hookData
) external returns (bytes4);
// Returns: IHooks.beforeRemoveLiquidity.selector (MUST NEVER REVERT for registered vaults or wind-downs)

function beforeSwap(
    address sender,
    PoolKey calldata key,
    IPoolManager.SwapParams calldata params,
    bytes calldata hookData
) external returns (bytes4, BeforeSwapDelta, uint24);
// Returns: (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0)
```

## 3. Unlock Callback Pattern
To interact with the v4 PoolManager (e.g. `modifyLiquidity`, `swap`, `donate`):
1. The caller contract (`CuratorVault`) calls:
   ```solidity
   poolManager.unlock(abi.encode(CallbackData(...)));
   ```
2. The `PoolManager` calls back `unlockCallback(bytes calldata rawData)` on `msg.sender`.
3. Inside `unlockCallback`:
   - Decode `rawData`.
   - Execute pool operations (e.g. `poolManager.modifyLiquidity(...)`).
   - Settle open deltas:
     - If `currencyDelta(address(this), currency) < 0`: Caller owes tokens to pool. Transfer tokens to `poolManager` and call `poolManager.settle()`.
     - If `currencyDelta(address(this), currency) > 0`: Pool owes tokens to caller. Call `poolManager.take(currency, recipient, amount)`.
4. When `unlockCallback` returns, `PoolManager` enforces that all net currency deltas are 0 (`CurrencyNotSettled` check).

## 4. Fee Collection via Zero-Liquidity modifyLiquidity
In Uniswap v4, LP fees accrue inside the pool without being automatically sent to the owner on every block.
To collect accumulated fees on an existing position without modifying principal:
```solidity
poolManager.modifyLiquidity(
    key,
    IPoolManager.ModifyLiquidityParams({
        tickLower: tickLower,
        tickUpper: tickUpper,
        liquidityDelta: 0,
        salt: salt
    }),
    bytes("")
);
```
Passing `liquidityDelta: 0` triggers v4 to compute accrued fees, updates the position's `feeGrowthInside0LastX128` and `feeGrowthInside1LastX128`, and credits the fees to the caller's balance delta. The caller can then take them during the unlock callback.

## 5. HookMiner and CREATE2 Deployment
Uniswap v4 verifies that `uint160(address(hook)) & ALL_HOOK_MASK == TARGET_FLAGS`.
To deploy at a valid hook address:
1. Use `HookMiner.find(deployer, flags, creationCode, constructorArgs)`.
2. `HookMiner` computes `keccak256(abi.encodePacked(creationCode, constructorArgs))` and iterates over `salt` (from 0 to `type(uint256).max`) until:
   ```solidity
   uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash)))) & 0x3FFF == 0x1A80
   ```
3. Deploy using CREATE2 (`new MandateHook{salt: salt}(...)` or through a CREATE2 factory).

## 6. Unichain Sepolia Reference Info
- **Chain ID:** `1301`
- **RPC URL:** `https://sepolia.unichain.org`
- **Uniswap v4 PoolManager:** `0x00B036B58a818B1BC34d502D3fe730dB729e62AC`
