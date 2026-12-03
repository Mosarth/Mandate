# Mandate — Known Limitations and Design Trade-offs

### 1. TWAP Oracle Granularity
- **Design:** The ring buffer in `MandateHook` maintains 64 observations storing `(blockTimestamp, tickCumulative)`.
- **Limitation:** In low-activity pools with infrequent swaps, the TWAP calculation relies on the last recorded observation. In local testnets or newly initialized pools with no prior swaps, the oracle consult falls back to the initial pool tick.

### 2. Epoch-Based Rebalance Rate Limiting
- **Design:** Rebalance frequency is guarded per epoch (e.g. max 3 rebalances per epoch) inside `beforeAddLiquidity`.
- **Limitation:** Rebalance count increments upon adding liquidity to new ranges. Rebalances that strictly pull liquidity or close positions without opening new ranges do not increment the counter, ensuring curators can always de-risk without hitting the rebalance ceiling.

### 3. Flash Accounting and Multi-Position Migration
- **Design:** `CuratorVault.migrate()` and `VaultMigrator.migrate()` execute atomic single-transaction cross-vault migrations, pulling proportional underlying from source and depositing into destination.
- **Limitation:** When migrating between vaults with different active position ranges, unallocated remainders are refunded in token amounts directly to the follower.

### 4. Non-Standard / Fee-On-Transfer Tokens
- **Design:** Standard ERC-20 tokens are supported.
- **Limitation:** Deflationary, rebase, or fee-on-transfer tokens will cause delta mismatches with Uniswap v4's exact settlement balance checks.
