# Mandate — Presentation Slides & Pitch Track

**Project ID:** HK-UHI11-1183  
**Theme:** Active Management and Curated Liquidity  
**Track:** Uniswap v4 Hook & Vault Architecture  

---

### Slide 1: The Problem — Curator Moral Hazard in Concentrated AMMs
- **The LP Dilemma:** Uniswap v4 enables hyper-capital-efficient concentrated liquidity, but passive LPs suffer impermanent loss without active management.
- **The Broken Curator Model:** Curators collect 10–20% performance fees during market rallies, but depositors absorb 100% of drawdowns.
- **Unenforceable Rules:** Risk limits and rebalance bounds are currently off-chain promises. When markets crash, rogue curators can gamble depositor funds on toxic out-of-range ticks with zero personal downside.

---

### Slide 2: The Solution — Mandate
- **Hook-Enforced Mandates:** Hardcoded boundary checks executed directly inside Uniswap v4's `beforeAddLiquidity` hook. If a curator attempts a trade or rebalance outside their approved mandate, the transaction reverts on-chain.
- **Skin in the Game:** Curators must lock slashable USDC bonds in `VaultFactory`.
- **True High-Water Mark:** Zero fees charged on recycled volatility; fees are minted exclusively on genuinely new net profit above the historical peak.
- **Frictionless Exit & Migration:** Single-transaction atomic cross-vault migration router with 0% exit fees during protected wind-down.

---

### Slide 3: Architecture Built on Uniswap v4
- **Uniswap v4 PoolManager:** Holds liquidity pools, calls `MandateHook` at key lifecycle points (`beforeAddLiquidity`, `beforeRemoveLiquidity`, `beforeSwap`, `afterInitialize`).
- **MandateHook (`0x1A80`):**
  - Maintains immutable registry of approved vault parameters.
  - Implements 64-observation TWAP ring buffer resistant to single-block price manipulation.
  - Verifies range width (`minRangeWidthTicks` $\le$ width $\le$ `maxRangeWidthTicks`) and rebalance rate limits (`maxRebalancesPerEpoch`).
- **VaultFactory & VaultMigrator:**
  - Manages curator bond escrow and TVL caps.
  - Slashes bonds to restore follower NAV on drawdown breaches.
  - Routes atomic cross-vault migrations.

---

### Slide 4: Real Token Setup & Live Unichain Sepolia Deployment
- **Network:** Unichain Sepolia Testnet (Chain ID `1301`)
- **Numeraire (USDC):** `0x31d0220469e10c4E71834a79b1f276d740d3768F` (Official Circle Testnet USDC, 6 decimals)
- **Paired Asset (WETH):** `0x4200000000000000000000000000000000000006` (Official Canonical WETH9, 18 decimals)
- **Zero Mock Tokens:** Deployments and tests run with official testnet tokens and faucets. Native ETH is wrapped to WETH via Canonical deposit.
- **Deployed Contracts:**
  - `PoolManager`: `0x00B036B58a818B1BC34d502D3fE730Db729e62AC`
  - `MandateHook`: `0x86B0CF8Aa750d9034e10642CA147B6EA9CDA9a80`
  - `VaultFactory`: `0xAe087602D7b02DD86a727931fcbb0c64305992B6`
  - `VaultMigrator`: `0x332823EB014b12826DAD3c0482E468fE01D4B8C2`

---

### Slide 5: Historical Replay & Invariant Verification
- **Test Suite:** 61/61 tests passing across 7 test suites on a pinned Unichain Sepolia fork.
- **82%+ Line Coverage:** Across all core contracts (`CuratorVault`, `MandateHook`, `VaultFactory`, `VaultMigrator`).
- **Backtest Scorecard:** 1,000 swap event historical replay demonstrates Conservative strategy successfully triggering automated drawdown slashing to protect depositors, while Dynamic Alpha compounds fee yield above HWM.

---

### Slide 6: Summary & Impact
- **Trust Replaced with Code:** Uniswap v4 hooks enforce LP discipline at the core protocol layer.
- **Symmetric Accountability:** Curators are rewarded for real alpha and penalized for excessive drawdown.
- **The Standard for Active Management:** Mandate establishes the professional accountability framework for curated liquidity on Uniswap v4.
