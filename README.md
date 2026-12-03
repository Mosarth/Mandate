# Mandate — Curator Accountability for Uniswap v4

[![Uniswap v4](https://img.shields.io/badge/Uniswap-v4-FF007A?logo=uniswap&logoColor=white)](https://uniswap.org)
[![Unichain Sepolia](https://img.shields.io/badge/Unichain%20Sepolia-1301-blue?logo=ethereum&logoColor=white)](https://sepolia.uniscan.xyz)
[![Foundry](https://img.shields.io/badge/Built%20with-Foundry-orange?logo=solidity&logoColor=white)](https://getfoundry.sh/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**Project ID:** `HK-UHI11-1183`  
**Theme:** Active Management and Curated Liquidity  
**Network:** Unichain Sepolia Testnet (`chainId: 1301`)  
**Live Application (Vercel):** [https://mandate-hook-three.vercel.app](https://mandate-hook-three.vercel.app)  
**Pitch Deck (Slide Deck):** [`docs/Mandate-Pitch-Deck.pptx`](./docs/Mandate-Pitch-Deck.pptx) ([Markdown Slides Outline](./SLIDES.md))  
**Demo Application:** TanStack Start + Vite + Tailwind CSS + Viem  

![Mandate — Hook-Enforced Curator Accountability for Uniswap v4](./docs/assets/mandate-cover-hero.jpg)

---

## Executive Summary

**Mandate** introduces an on-chain curator accountability and risk enforcement layer built exclusively on **Uniswap v4**. 

In conventional DeFi vaults, liquidity providers (followers) delegate capital to curators under off-chain promises. Curators harvest lucrative management and performance fees during bull runs while followers absorb 100% of downside risk, toxic impermanent loss, and protocol drawdowns. 

Mandate solves this structural agency dilemma through four cryptographically enforced primitives:
1. **Hook-Enforced Mandates:** Tick range widths, active position caps, and rebalance frequencies are validated natively inside the Uniswap v4 `beforeAddLiquidity` hook. Out-of-bounds actions revert atomically at the pool level.
2. **True High-Water Mark (HWM) Fee Mechanism:** Performance fees are settled strictly at epoch boundaries using a 30-minute TWAP oracle. Fee shares are minted if and only if the share price exceeds the historical peak NAV.
3. **Slashable Upfront Curator Bonds:** Curators post slashable capital (in 6-decimal USDC numeraire) prior to accepting follower deposits. Breaching the maximum drawdown threshold slashes the bond directly into the vault to reimburse depositors and shifts the vault into protected wind-down.
4. **Atomic Cross-Vault Migrations:** Followers can migrate between vaults in a single transaction without exposing themselves to intermediate token transfers, MEV extraction, or uncollateralized slippage. When a source vault is in wind-down, followers migrate or withdraw with a guaranteed **0% exit fee**.

---

## Live Unichain Sepolia Deployments (`chainId: 1301`)

All contracts are deployed and verified on **Unichain Sepolia**, Uniswap's native L2 rollup network. Mandate operates exclusively with real testnet tokens (**Circle USDC** as 6-decimal numeraire and **Canonical WETH9**). Zero mock tokens are used.

- **Network Name:** Unichain Sepolia
- **Chain ID:** `1301`
- **RPC URL:** `https://sepolia.unichain.org`
- **Block Explorer:** [Uniscan (sepolia.uniscan.xyz)](https://sepolia.uniscan.xyz)
- **Deployer EOA:** [`0xa5325031120B9d136b54faF40517181C997E1676`](https://sepolia.uniscan.xyz/address/0xa5325031120B9d136b54faF40517181C997E1676)

### Contract Addresses

| Contract | Address | Uniscan Explorer Link | Description |
|---|---|---|---|
| **PoolManager** | `0x00B036B58a818B1BC34d502D3fE730Db729e62AC` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x00B036B58a818B1BC34d502D3fE730Db729e62AC) | Official Uniswap v4 PoolManager on Unichain Sepolia |
| **MandateHook** | `0x29e775C699cA99286c32130cBf6F43FAeeE21a80` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x29e775C699cA99286c32130cBf6F43FAeeE21a80) | Mined via CREATE2 with permission mask `0x1a80` |
| **VaultDeployer** | `0x9a230338424361ac4cf4fe9aac65456a61bf7abb` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x9a230338424361ac4cf4fe9aac65456a61bf7abb) | Factory helper ensuring EIP-170 compliance (< 24.5KB) |
| **VaultFactory** | `0xdE702051723d16fb2392ca020054A528B031811f` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0xdE702051723d16fb2392ca020054A528B031811f) | Escrows curator bonds, enforces TVL caps, manages slashes |
| **VaultMigrator** | `0x7d5b0A9854EF266C77e5e8bc911f7c821502dE91` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x7d5b0A9854EF266C77e5e8bc911f7c821502dE91) | Atomic single-transaction cross-vault migration router |
| **Currency0 (USDC)** | `0x31d0220469e10c4E71834a79b1f276d740d3768F` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x31d0220469e10c4E71834a79b1f276d740d3768F) | Official Circle testnet USDC (6 decimals, numeraire) |
| **Currency1 (WETH)** | `0x4200000000000000000000000000000000000006` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x4200000000000000000000000000000000000006) | Official Canonical WETH9 on Unichain Sepolia (18 decimals) |
| **Conservative Vault** | `0x02C69E9D75B4dDBB76337Ba7F98face776Dec9ff` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x02C69E9D75B4dDBB76337Ba7F98face776Dec9ff) | `[-120, 120]` tick range, 8% max drawdown, 10% perf fee |
| **Dynamic Vault** | `0xae68C9141586bE8549A97f15f5BD30e0F5137C99` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0xae68C9141586bE8549A97f15f5BD30e0F5137C99) | `[-480, 480]` tick range, 15% max drawdown, 15% perf fee |

### Verified On-Chain Transactions

| Transaction Action | Tx Hash | Explorer Link |
|---|---|---|
| **CREATE2 Deploy MandateHook** | `0x89d29a174d423d2614905aabfc9f6dd4d0468e31cb87cfd1de19d1f63ee50bfd` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x89d29a174d423d2614905aabfc9f6dd4d0468e31cb87cfd1de19d1f63ee50bfd) |
| **Deploy VaultDeployer** | `0x3110c7956a92a7cb94ea73c2951e9f95ac24a2b3bb61ba16ecdb65287e7b0e70` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x3110c7956a92a7cb94ea73c2951e9f95ac24a2b3bb61ba16ecdb65287e7b0e70) |
| **Deploy VaultFactory** | `0x9d29ef26cb075c2eb21832f308e213bb5a433184f9ad1ff2aa67f12134bc595c` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x9d29ef26cb075c2eb21832f308e213bb5a433184f9ad1ff2aa67f12134bc595c) |
| **Set Factory on MandateHook** | `0x33daa63450c7c346412b2452d904b5537da14955cb15fb130b0f82ca7a8d9fa5` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x33daa63450c7c346412b2452d904b5537da14955cb15fb130b0f82ca7a8d9fa5) |
| **Initialize Uniswap v4 Pool** | `0x6a458e0cd3ff36926bcea5380f082a4a67d9b3f5302a8f0870ecdc5fba903811` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x6a458e0cd3ff36926bcea5380f082a4a67d9b3f5302a8f0870ecdc5fba903811) |
| **Approve USDC to VaultFactory** | `0xb822e76e127043f72928ac991e5807f6eb4395f21eba0726abd13e6d30da0fdc` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0xb822e76e127043f72928ac991e5807f6eb4395f21eba0726abd13e6d30da0fdc) |
| **Create Conservative Vault** | `0x661abd9980b6b90c9e6cef6e1767942611054f5201ec452d2f9affb68d9e7b3a` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x661abd9980b6b90c9e6cef6e1767942611054f5201ec452d2f9affb68d9e7b3a) |
| **Create Dynamic Vault** | `0x05b783929218228fc56fb231a35306f33470f149c142b8c458099f54b23c1762` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x05b783929218228fc56fb231a35306f33470f149c142b8c458099f54b23c1762) |
| **Deposit 1.0 USDC (Conservative)** | `0x6739eab86eaae45a03e07d2f91634740a00c9df96165eaaf6629e254ce35bd91` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x6739eab86eaae45a03e07d2f91634740a00c9df96165eaaf6629e254ce35bd91) |
| **Deposit 1.0 USDC (Dynamic)** | `0x8c184fdef6aa60a7a4b823827a1cf81a9684248cdfb8f9326c0ded686c7dd3a0` | [Uniscan Tx](https://sepolia.uniscan.xyz/tx/0x8c184fdef6aa60a7a4b823827a1cf81a9684248cdfb8f9326c0ded686c7dd3a0) |

---

## Architecture & Data Flow

![Mandate Protocol Architecture — Uniswap v4 PoolManager, MandateHook (0x1A80), VaultFactory & CuratorVault, and VaultMigrator](./docs/assets/protocol-architecture.png)

### Three On-Chain Primitives

![Mandate Three On-Chain Primitives — MandateHook, CuratorVault, and VaultMigrator](./docs/assets/protocol-modules.png)

<details>
<summary>Text / ASCII Architecture Reference</summary>

```
                                  +---------------------------------------------+
                                  |                 Uniswap v4                  |
                                  |                 PoolManager                 |
                                  +----------------------+----------------------+
                                                         |
                          beforeAddLiquidity()           |  beforeSwap() (TWAP update)
                          beforeRemoveLiquidity()        |  afterInitialize()
                                                         v
                                  +---------------------------------------------+
                                  |                 MandateHook                 |
                                  |  - Bitmask 0x1A80 Validation                |
                                  |  - 64-Cardinality Geometric TWAP Buffer     |
                                  |  - Range Width & Rebalance Frequency Gate   |
                                  +----------------------+----------------------+
                                                         |
                     +-----------------------------------+-----------------------------------+
                     |                                                                       |
                     v                                                                       v
      +------------------------------+                                        +------------------------------+
      |         VaultFactory         |                                        |         VaultMigrator        |
      |  - Escrows Curator Bonds     |<---------------------------------------|  - Single-Tx Atomic Route    |
      |  - Enforces TVL Caps         |            migrates capital            |  - Pro-rata LP Share Burn    |
      |  - Slashes Bond on Drawdown  |                                        |  - Flash-netted Reinvestment |
      +--------------+---------------+                                        +------------------------------+
                     | creates & escrows
                     v
      +------------------------------+
      |         CuratorVault         |
      |  - ERC-20 Pro-Rata LP Shares |
      |  - TWAP Fair-Value Valuation |
      |  - High-Water Mark Settle    |
      |  - Protected Wind-Down State |
      +------------------------------+
```

</details>

---

## Hook Permissions & Bitmask Verification

Uniswap v4 encodes hook permissions directly in the hook contract's deployment address. `MandateHook` requires exactly four callback points:

```solidity
uint160 constant AFTER_INITIALIZE_FLAG       = 1 << 12; // 0x1000
uint160 constant BEFORE_ADD_LIQUIDITY_FLAG   = 1 << 11; // 0x0800
uint160 constant BEFORE_REMOVE_LIQUIDITY_FLAG= 1 << 9;  // 0x0200
uint160 constant BEFORE_SWAP_FLAG            = 1 << 7;  // 0x0080
// Combined bitmask: 0x1000 | 0x0800 | 0x0200 | 0x0080 = 0x1A80
```

- **Mined Address:** `0x29e775C699cA99286c32130cBf6F43FAeeE21a80`
- **Address Suffix:** `0x1a80` matches the bitmask requirement.
- **Verification:** When `PoolManager.initialize()` executes, it checks `address(hook).isValidHookAddress()`, confirming all flags match without delta-returning requirements.

---

## Detailed Mechanism Specifications

![Immutable Mandate Bounds — MandateHook (0x1A80) Pool-Level Gate](./docs/assets/hook-guardrails.png)

### 1. Hook-Level Mandate Enforcement
When a curator calls `rebalance()` on a `CuratorVault`, the vault interacts with the `PoolManager` to modify liquidity. The `MandateHook.beforeAddLiquidity` hook intercepts the transaction:
- **Tick Range Verification:** Enforces $\text{tickUpper} - \text{tickLower} \in [\text{minRangeWidthTicks}, \text{maxRangeWidthTicks}]$. Toxic JIT concentration or inactive wide ranges are rejected.
- **Rebalance Rate Limiting:** Enforces rebalance count per epoch $\le \text{maxRebalancesPerEpoch}$. The counter resets cleanly once `block.timestamp >= lastEpochStart + epochLength`.
- **Wind-Down Safeguard:** In `WindDown` status, adding liquidity is blocked permanently. Conversely, removing liquidity is **never blocked**, ensuring followers can always exit with their assets.

### 2. TWAP NAV & Fair-Value Valuation
Vault NAV is computed on-demand using the hook's 30-minute geometric TWAP oracle, insulating the vault against sandwich attacks, flash loans, and pool manipulation:
$$\text{NAV} = \text{USDC Holdings} + (\text{WETH Holdings} \times \text{TWAP Price})$$
$$\text{Share Price} = \frac{\text{NAV}}{\text{Total Shares}}$$

### 3. True High-Water Mark Fee Settlement
Performance fees can only be triggered after the epoch duration has elapsed ($t \ge t_{\text{last}} + \text{epochLength}$):
- If $\text{Share Price} \le \text{HWM}$: **Zero fee shares are minted**.
- If $\text{Share Price} > \text{HWM}$:
  $$\Delta P = \text{Share Price} - \text{HWM}$$
  $$\text{Fee Value} = \text{Total Shares} \times \Delta P \times \frac{\text{perfFeeBps}}{10,000}$$
  $$\text{Shares to Mint} = \frac{\text{Fee Value}}{\text{Share Price}}$$
  $$\text{HWM}_{\text{new}} = \text{Share Price}$$

### 4. Slashable Curator Bonds & TVL Capping
- **Bond Escrow:** Curators deposit capital into `VaultFactory` in 6-decimal USDC numeraire.
- **TVL Cap:** Total allowable vault TVL is capped strictly by the bond ratio:
  $$\text{TVL}_{\text{max}} = \frac{\text{Curator Bond} \times 10,000}{\text{minBondRatioBps}}$$
- **Drawdown Breach & Slashing:** If $\text{Share Price} < \text{HWM} \times (1 - \text{maxDrawdownBps} / 10,000)$, the vault transitions automatically into `WindDown`. The excess loss is slashed directly from the curator's escrowed bond and transferred into the vault contract to replenish follower capital:
  $$\text{Actual Slash} = \min\left(\text{Escrowed Bond},\, \text{Excess Loss} \times \frac{\text{slashBps}}{10,000}\right)$$

### 5. Atomic Single-Transaction Migration
`VaultMigrator` allows followers to move their capital between vaults on the same pool atomically:
1. Burns follower shares in Vault A and withdraws pro-rata underlying assets (USDC & WETH).
2. If Vault A is in `WindDown`, **0% exit fee is charged**.
3. Deposits the underlying assets into Vault B, mints Vault B shares, and transfers them directly to the follower.
4. Any non-invested asset dust is refunded directly to the follower in the same transaction.

---

## Who-Pays-Whom Matrix

![Mandate Incentive Alignment — Who Pays Whom & Bond Slashing Flows](./docs/assets/incentive-alignment.jpg)

| Action | Who Initiates | Fee / Capital Flow | Who Receives |
|---|---|---|---|
| **Follower Deposit** | Follower | Proportional assets (USDC / WETH) | Vault (receives LP shares) |
| **Normal Follower Exit** | Follower | Exit fee only if $P > \text{HWM}$ | Curator (profit fee) + Follower (pro-rata assets) |
| **Wind-Down Follower Exit** | Follower | **0% Exit Fee** | Follower (100% pro-rata assets) |
| **Performance Settle** | Anyone (permissionless) | Dilution fee shares on net profit | Curator |
| **Drawdown Slash** | Anyone (at `settle()`) | $\min(\text{Bond}, \text{excess loss} \times \text{slashBps})$ | **Vault** (reimburses followers directly) |
| **Atomic Migration** | Follower | Source exit fee (if profitable); **0% in wind-down** | Destination Vault |

---

## Synthetic Replay Benchmark (1,000 Swaps)

![1,000-Swap Synthetic Replay Benchmark — Dynamic Alpha (+7.64%), Passive Hold (+6.20%), Conservative Yield (+3.97%)](./docs/assets/replay-benchmark.png)

---

## Local Development & Testing

![Verified Traction & Security Scorecard — 5 Live Contracts, 69/69 Foundry Tests, 82%-100% Coverage, Live on Vercel](./docs/assets/traction-scorecard.png)

### Prerequisites
- [Foundry](https://getfoundry.sh/) (`forge`, `cast` v1.9.0+)
- [Bun](https://bun.sh/) (v1.2+) or Node.js (v20+)

### 1. Smart Contract Test Suites (Foundry)
The smart contract suite includes **69 passing tests** across 9 suites (`Stage0`–`Stage7`): unit, pinned Unichain Sepolia fork, adversarial, **10 stateless fuzz tests** (256 runs each), and **5 stateful Foundry invariants** (`Stage7InvariantTest`, 64 runs × 24 depth = 1,536 randomized multi-actor sequences with 0 reverts):

```bash
cd contracts

# Run all 69 unit, fork, fuzz, and stateful invariant tests
forge test

# Run stateful invariant suite only
forge test --match-contract Stage7InvariantTest -vv

# Measure smart contract test coverage
forge coverage --no-match-contract Stage7FuzzTest --ir-minimum

# Inspect contract bytecode sizes against EIP-170 limit
forge build --sizes
```

#### Core Contract Coverage (`forge coverage`)
| Contract | % Lines | % Statements | % Functions |
|---|---:|---:|---:|
| `src/VaultDeployer.sol` | **100.00%** (2/2) | **100.00%** (1/1) | **100.00%** (1/1) |
| `src/VaultFactory.sol` | **96.08%** (49/51) | **90.16%** (55/61) | **87.50%** (7/8) |
| `src/VaultMigrator.sol` | **88.46%** (23/26) | **81.82%** (27/33) | **100.00%** (2/2) |
| `src/CuratorVault.sol` | **84.42%** (233/276) | **81.40%** (302/371) | **91.67%** (22/24) |
| `src/MandateHook.sol` | **82.40%** (103/125) | **80.13%** (125/156) | **68.42%** (13/19)* |

*\*The 6 uncalled functions in `MandateHook.sol` are the unused Uniswap v4 hook callback stubs (`HookNotImplemented`).*

### 2. Frontend Web Application
The frontend is built with **TanStack Start**, **Vite**, **Tailwind CSS**, and **Viem**:

```bash
# Install dependencies
bun install

# Run frontend tests
bun run test

# Start local development server
bun run dev

# Build production bundle (Client, SSR, and Nitro server)
bun run build
```

Open [http://localhost:3000](http://localhost:3000) to access the Mandate dashboard.

---

## Funding Demo Wallets (Official Faucets)

Mandate operates with genuine testnet tokens. No mock minting functions are deployed.

1. **Obtain Native Unichain ETH:**
   - Faucet: [https://faucet.unichain.org](https://faucet.unichain.org)
   - Paste your wallet address and request testnet ETH for gas.
2. **Wrap Native ETH to WETH:**
   - Use the **Wrap ETH → WETH** quick action in the Mandate dashboard header, or execute via `cast`:
   ```bash
   cast send 0x4200000000000000000000000000000000000006 "deposit()" \
     --value 0.05ether \
     --rpc-url https://sepolia.unichain.org \
     --private-key $PRIVATE_KEY
   ```
3. **Obtain Circle Testnet USDC:**
   - Official Circle Faucet: [https://faucet.circle.com](https://faucet.circle.com)
   - Select network: **Unichain Sepolia**
   - Token: **USDC** (`0x31d0220469e10c4E71834a79b1f276d740d3768F`)

---

## 4-Minute Demo Script

1. **Problem Statement (0:00 - 0:30):**  
   Highlight the curator agency dilemma in passive vaults: curators extract upside fees, depositors take 100% of losses, and risk mandates are non-binding.
2. **Accountability Architecture (0:30 - 1:00):**  
   Explain the 4-pillared architecture: hook-enforced bounds (`0x1a80`), TWAP NAV, upfront USDC bonds, and single-tx migrations.
3. **Live Unichain Sepolia Demo (1:00 - 3:00):**
   - **Connect Wallet:** Connect to Unichain Sepolia (`chainId: 1301`). Real ETH and USDC balances load dynamically.
   - **Follower Deposit:** Follower approves USDC & WETH and deposits into the Conservative Vault. Vault mints pro-rata LP shares.
   - **Enforced Mandate Rejection:** Curator attempts an out-of-bounds rebalance with a tick range $< 120$ ticks. Uniswap v4's `beforeAddLiquidity` hook reverts the transaction.
   - **High-Water Mark Settlement:** Epoch passes profitably. `settle()` mints performance fee shares strictly on new profit above the HWM.
   - **Drawdown Breach & Bond Slash:** Simulated price drop triggers a breach. Curator's USDC bond is slashed directly into the vault to restore depositor NAV, and the vault transitions to `WindDown`.
   - **Atomic Migration:** Follower executes a 1-transaction migration from the wind-down vault to the Dynamic Vault with a guaranteed **0% exit fee**.
4. **Historical Replay Backtest (3:00 - 3:30):**  
   Review the backtest scorecard ([`contracts/SCORECARD.md`](contracts/SCORECARD.md)) comparing Conservative vs Dynamic strategies over 1,000 historical swaps.
5. **Conclusion (3:30 - 4:00):**  
   Curation without enforcement is speculation; with Mandate on Uniswap v4, it is an enforced financial standard.

---

## Repository Structure

```
mandate/
├── contracts/
│   ├── src/
│   │   ├── MandateHook.sol          # Core Uniswap v4 hook (0x1a80 bitmask)
│   │   ├── CuratorVault.sol         # ERC-20 vault with TWAP NAV & HWM logic
│   │   ├── VaultFactory.sol         # Bond escrow, TVL caps, slash execution
│   │   ├── VaultDeployer.sol        # EIP-170 compliance deployer
│   │   ├── VaultMigrator.sol        # Single-tx atomic migration router
│   │   └── types/Mandate.sol        # Mandate struct & validation rules
│   ├── script/
│   │   ├── DeployAndDemo.s.sol      # Complete Unichain Sepolia deployment script
│   │   ├── FundVaults.s.sol         # Faucet funding helper script
│   │   └── replay_harness.py        # Historical swap replay & backtester
│   ├── test/                        # 9 comprehensive test suites (69 tests: unit, fork, fuzz & invariants)
│   ├── DEPLOYMENTS.md               # Verified Unichain Sepolia deployment report
│   ├── SCORECARD.md                 # 1,000-swap backtest performance report
│   └── LIMITATIONS.md               # Engineering trade-offs & security disclosures
├── docs/
│   ├── Mandate-Pitch-Deck.pptx      # Project pitch deck presentation (10 slides)
│   └── assets/                      # Architecture, primitives, guardrails, incentive & traction diagrams
├── src/
│   ├── routes/index.tsx             # TanStack Start main dashboard route
│   ├── lib/mandate-dashboard.ts     # Unichain Sepolia configuration & contract interfaces
│   └── test/                        # Frontend unit & routing tests
├── package.json
└── README.md
```

---

## Security & Disclosures

- **Never Commit Secrets:** Private keys and mnemonic phrases must never be committed to source control. Use environment variables with secure keystores or hardware wallets.
- **Audits:** These contracts were developed for the Uniswap v4 Hookathon on Unichain Sepolia. They are experimental and have not undergone a formal third-party security audit.
- **Honest Limitations:** See [`contracts/LIMITATIONS.md`](contracts/LIMITATIONS.md) for detailed disclosures on TWAP lag, gas overhead, and illiquid pool assumptions.

---

**Built with pride for the Uniswap v4 Hookathon on Unichain.**
