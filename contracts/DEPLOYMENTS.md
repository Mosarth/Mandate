# Mandate — Deployment Summary & Architecture

### Live Unichain Sepolia Testnet Deployments (Chain ID: `1301`)

- **Network:** Unichain Sepolia Testnet
- **Chain ID:** `1301`
- **RPC URL:** `https://sepolia.unichain.org`
- **Block Explorer:** [Uniscan (sepolia.uniscan.xyz)](https://sepolia.uniscan.xyz)
- **Deployer EOA:** [`0xa5325031120B9d136b54faF40517181C997E1676`](https://sepolia.uniscan.xyz/address/0xa5325031120B9d136b54faF40517181C997E1676)

| Contract | Unichain Sepolia Address | Uniscan Link | Description |
|---|---|---|---|
| **PoolManager** | `0x00B036B58a818B1BC34d502D3fE730Db729e62AC` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x00B036B58a818B1BC34d502D3fE730Db729e62AC) | Official Uniswap v4 PoolManager on Unichain Sepolia |
| **MandateHook** | `0x29e775C699cA99286c32130cBf6F43FAeeE21a80` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x29e775C699cA99286c32130cBf6F43FAeeE21a80) | Enforces position width, rebalance caps & TWAP oracle (Mask `0x1a80`) |
| **VaultDeployer** | `0x9a230338424361ac4cf4fe9aac65456a61bf7abb` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x9a230338424361ac4cf4fe9aac65456a61bf7abb) | Decoupled deployer contract to keep bytecode strictly below EIP-170 |
| **VaultFactory** | `0xdE702051723d16fb2392ca020054A528B031811f` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0xdE702051723d16fb2392ca020054A528B031811f) | Escrows curator bonds, enforces TVL caps & handles slashing |
| **VaultMigrator** | `0x7d5b0A9854EF266C77e5e8bc911f7c821502dE91` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x7d5b0A9854EF266C77e5e8bc911f7c821502dE91) | Atomic single-transaction cross-vault migration router |
| **Currency0 (USDC)** | `0x31d0220469e10c4E71834a79b1f276d740d3768F` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x31d0220469e10c4E71834a79b1f276d740d3768F) | Circle official testnet USDC (6 decimals, numeraire) |
| **Currency1 (WETH)** | `0x4200000000000000000000000000000000000006` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x4200000000000000000000000000000000000006) | Official Canonical WETH9 on Unichain Sepolia (18 decimals) |
| **Conservative Vault** | `0x02C69E9D75B4dDBB76337Ba7F98face776Dec9ff` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0x02C69E9D75B4dDBB76337Ba7F98face776Dec9ff) | Narrow range LP, 8% max drawdown, 10% perf fee (2 USDC Bond Escrowed) |
| **Dynamic Vault** | `0xae68C9141586bE8549A97f15f5BD30e0F5137C99` | [View on Uniscan](https://sepolia.uniscan.xyz/address/0xae68C9141586bE8549A97f15f5BD30e0F5137C99) | Wide range LP, 15% max drawdown, 15% perf fee (2 USDC Bond Escrowed) |

---

### On-Chain Broadcast Transactions

| Action / Contract | Tx Hash | Explorer Link |
|---|---|---|
| **Deploy MandateHook (CREATE2)** | `0x89d29a174d423d2614905aabfc9f6dd4d0468e31cb87cfd1de19d1f63ee50bfd` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x89d29a174d423d2614905aabfc9f6dd4d0468e31cb87cfd1de19d1f63ee50bfd) |
| **Deploy VaultDeployer** | `0x3110c7956a92a7cb94ea73c2951e9f95ac24a2b3bb61ba16ecdb65287e7b0e70` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x3110c7956a92a7cb94ea73c2951e9f95ac24a2b3bb61ba16ecdb65287e7b0e70) |
| **Deploy VaultFactory** | `0x9d29ef26cb075c2eb21832f308e213bb5a433184f9ad1ff2aa67f12134bc595c` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x9d29ef26cb075c2eb21832f308e213bb5a433184f9ad1ff2aa67f12134bc595c) |
| **Set Factory on MandateHook** | `0x33daa63450c7c346412b2452d904b5537da14955cb15fb130b0f82ca7a8d9fa5` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x33daa63450c7c346412b2452d904b5537da14955cb15fb130b0f82ca7a8d9fa5) |
| **Initialize Uniswap v4 Pool** | `0x6a458e0cd3ff36926bcea5380f082a4a67d9b3f5302a8f0870ecdc5fba903811` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x6a458e0cd3ff36926bcea5380f082a4a67d9b3f5302a8f0870ecdc5fba903811) |
| **Approve USDC to VaultFactory** | `0xb822e76e127043f72928ac991e5807f6eb4395f21eba0726abd13e6d30da0fdc` | [Uniscan](https://sepolia.uniscan.xyz/tx/0xb822e76e127043f72928ac991e5807f6eb4395f21eba0726abd13e6d30da0fdc) |
| **Create Conservative Vault** | `0x661abd9980b6b90c9e6cef6e1767942611054f5201ec452d2f9affb68d9e7b3a` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x661abd9980b6b90c9e6cef6e1767942611054f5201ec452d2f9affb68d9e7b3a) |
| **Create Dynamic Vault** | `0x05b783929218228fc56fb231a35306f33470f149c142b8c458099f54b23c1762` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x05b783929218228fc56fb231a35306f33470f149c142b8c458099f54b23c1762) |
| **Deposit 1.0 USDC (Conservative)** | `0x6739eab86eaae45a03e07d2f91634740a00c9df96165eaaf6629e254ce35bd91` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x6739eab86eaae45a03e07d2f91634740a00c9df96165eaaf6629e254ce35bd91) |
| **Deposit 1.0 USDC (Dynamic)** | `0x8c184fdef6aa60a7a4b823827a1cf81a9684248cdfb8f9326c0ded686c7dd3a0` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x8c184fdef6aa60a7a4b823827a1cf81a9684248cdfb8f9326c0ded686c7dd3a0) |

---

### Hook Permissions & Bitmask Verification
MandateHook requests four hook permissions with no delta-returning flags:
- `AFTER_INITIALIZE_FLAG`: `1 << 12` (`0x1000`)
- `BEFORE_ADD_LIQUIDITY_FLAG`: `1 << 11` (`0x0800`)
- `BEFORE_REMOVE_LIQUIDITY_FLAG`: `1 << 9` (`0x0200`)
- `BEFORE_SWAP_FLAG`: `1 << 7` (`0x0080`)
- **Combined Permission Mask:** `0x1A80`
- **Address Verification:** The lower 2 bytes of `0x29e775C699cA99286c32130cBf6F43FAeeE21a80` match `0x1a80` exactly (`...1a80`).

---

### Funding the Demo Wallets (No Mock Minting)
All testing and demo flows use official faucet-funded tokens on Unichain Sepolia:

1. **Obtain Native Unichain ETH:**
   - Use the official Unichain Sepolia Faucet: [https://faucet.unichain.org](https://faucet.unichain.org)
2. **Wrap ETH to WETH:**
   - Call standard `deposit()` payable function on Canonical WETH (`0x4200000000000000000000000000000000000006`).
   ```bash
   cast send 0x4200000000000000000000000000000000000006 "deposit()" --value 0.05ether --rpc-url https://sepolia.unichain.org --private-key $PRIVATE_KEY
   ```
3. **Obtain Circle Testnet USDC:**
   - Use Circle's official Web3 faucet: [https://faucet.circle.com](https://faucet.circle.com) (select network *Unichain Sepolia*).
4. **Fund Participants:**
   - Curator wallet: Holds USDC for bond escrow (`0xa5325031120B9d136b54faF40517181C997E1676`).
   - Follower wallet 1: Holds USDC for deposits into Conservative Vault.
   - Follower wallet 2: Holds USDC for deposits and cross-vault migration.
