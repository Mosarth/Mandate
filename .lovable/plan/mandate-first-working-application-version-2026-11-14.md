# Mandate: first working application version

## Product experience
- Replace the starter screen with a minimal, polished Mandate dashboard focused on curated Uniswap liquidity vaults.
- Add Overview, Vaults, Curator Studio, Replay, and About views with consistent navigation and a compact, responsive layout.
- Show clear sample/preview labels wherever dashboard figures or actions are not connected to deployed contracts.

## Core workflows
- Enable searching and inspecting sample vaults, switching chart ranges, and opening deposit, withdraw, and migration previews.
- Provide curator controls and a replay scorecard as explicitly non-live previews; explain that wallet transactions and historical-chain replay are not connected.
- Include the brief's who-pays-whom explanation and mandate guardrails in the app.

## Technical details
- Keep this first version in the existing TanStack Start home route; use the existing component library and semantic design tokens.
- Add app-specific page metadata and responsive styling, plus focused tests for navigation and vault search.
- No contracts, wallet connection, persistent storage, or testnet deployment are present in the starter, so do not claim those are implemented.
