# Product Requirements Document (PRD) — Mandate

**Project ID:** HK-UHI11-1183  
**Theme:** Active Management and Curated Liquidity  
**Platform:** Uniswap v4 on Unichain Sepolia (Chain ID `1301`)  
**Numeraire:** USDC (`0x31d0220469e10c4E71834a79b1f276d740d3768F`, 6 decimals)  
**Paired Asset:** Canonical WETH (`0x4200000000000000000000000000000000000006`, 18 decimals)  

---

## 1. Executive Summary & Objective

In concentrated liquidity AMMs like Uniswap v3 and v4, passive LPs frequently underperform due to impermanent loss and static ranges. While active management (curated vaults) aims to optimize returns, existing vault protocols create severe principal-agent misalignment:
1. **Asymmetric Risk:** Curators extract management/performance fees from short-term upside, while followers absorb 100% of market crashes and bad rebalances.
2. **Unenforceable Mandates:** Curators advertise tight ranges and disciplined management, but off-chain commitments cannot stop a rogue or compromised curator from dumping liquidity into toxic out-of-range positions.
3. **High Migration Friction:** Followers stuck in failing or wind-down vaults must undergo multi-step withdrawals, incur double gas, handle intermediate tokens, and face front-running.

**Mandate** introduces a trust-minimized curator accountability protocol native to **Uniswap v4**:
- Hook-enforced risk parameters (`MandateHook`) that block out-of-mandate liquidity operations at the pool level.
- Escrowed curator bonds (`VaultFactory`) that are slashed into vault NAV when drawdown limits are breached.
- True High-Water Mark (`HWM`) fee accounting ensuring performance fees are earned exclusively on newly minted profit.
- Single-transaction atomic cross-vault migration (`VaultMigrator`) with zero exit fees during vault wind-down.

---

## 2. System Architecture & Components

### 2.1 MandateHook (`IHooks`, Uniswap v4)
- **Permissions:** `afterInitialize` (`0x1000`), `beforeAddLiquidity` (`0x0800`), `beforeRemoveLiquidity` (`0x0200`), `beforeSwap` (`0x0080`). Target flags mask: `0x1A80`.
- **Role:**
  - Maintains an immutable registry of curator mandates (`minRangeWidthTicks`, `maxRangeWidthTicks`, `maxPositions`, `maxRebalancesPerEpoch`).
  - Implements a 64-cardinality ring buffer of `(blockTimestamp, tickCumulative)` observations to provide manipulation-resistant TWAP valuations.
  - Verifies all liquidity additions against the vault's registered mandate. Out-of-mandate rebalances revert in `beforeAddLiquidity`.
  - Guarantees removals are never blocked, even during vault wind-down or emergency exits.

### 2.2 VaultFactory
- **Role:**
  - Deploys new `CuratorVault` instances and registers their immutable parameters with `MandateHook`.
  - Escrows slashable curator bonds in numeraire (USDC).
  - Enforces TVL caps calculated dynamically as $\text{Bond} / \text{minBondRatioBps}$.
  - Slashes curator bonds upon verifiable drawdown breach at epoch settlement, directly reimbursing the vault.

### 2.3 CuratorVault (`ERC20`)
- **Role:**
  - Issues tokenized ERC-20 vault shares representing proportional claims on active pool liquidity and idle reserves.
  - Tracks High-Water Mark (`HWM`) NAV per share using TWAP-based fair value calculations.
  - Dilutes curator performance fee shares only when share price exceeds prior peak.
  - Automatically enters `WindDown` status if drawdown exceeds `maxDrawdownBps`, disabling deposits and rebalances while enabling fee-free exits.

### 2.4 VaultMigrator
- **Role:**
  - Enables atomic cross-vault migration in a single transaction.
  - Burns shares in source vault, redeems underlying liquidity, calculates flash-netted asset deltas, and deposits into destination vault.
  - Automatically applies 0% exit fee if source vault is in wind-down.
  - Refunds any residual unallocated dust directly to follower.

---

## 3. Financial & Risk Invariants

1. **Monotonic High-Water Mark:**
   $$\text{HWM}_{t+1} = \max(\text{HWM}_t, P_{\text{TWAP}, t+1})$$
2. **Performance Fee Bound:**
   $$\text{Fee Shares} \le \text{perfFeeBps} \times (\text{Gain}) \quad \forall \text{ epochs}$$
3. **Solvency & Conservation:**
   $$\sum \text{Follower Claims} + \text{Idle Reserves} = \text{Total NAV}$$
4. **Drawdown Slashing:**
   $$\text{Slash Amount} = \min\left(\text{Bond}, \frac{\text{Loss} - \text{MaxLossThreshold}}{\text{NAV}_{\text{peak}}} \times \text{slashBps} \times \text{Bond}\right)$$
   Slashed bond assets are transferred directly from `VaultFactory` into the affected `CuratorVault`, lifting depositor share value.

---

## 4. User Personas & Workflows

### 4.1 Follower (Liquidity Provider)
1. Views curated vaults, inspects mandate parameters (range limits, fee bps, drawdown threshold).
2. Connects wallet, checks USDC and WETH balances (with built-in faucet and WETH deposit wrapping).
3. Deposits assets; receives ERC-20 vault shares.
4. If curator underperforms or enters wind-down, follower initiates 1-click atomic migration to a better vault or withdraws at 0% fee.

### 4.2 Curator (Active LP Manager)
1. Deploys vault via `VaultFactory`, parameters sealed on-chain.
2. Posts slashable bond in USDC.
3. Manages pool liquidity within mandate bounds via `CuratorVault.rebalance()`.
4. Earns performance fees minted as vault shares upon permissionless `settle()` calls.

---

## 5. Scope & Boundary Conditions

- **Built Exclusively on Uniswap v4:** No third-party keepers, bridges, or external oracle dependencies.
- **Real Tokens Only:** Deployed and tested on Unichain Sepolia with official USDC (`0x31d02204...`) and Canonical WETH (`0x42000000...`).
- **No Native ETH Edge Cases in Vault:** The vault operates entirely on standard ERC-20 tokens, using WETH for the volatile pair asset.
