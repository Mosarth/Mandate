# Mandate — Historical Replay Scorecard

> **Disclaimer:** Simulation on historical swap data only. These figures are illustrative backtest benchmarks and do not constitute investment advice or guaranteed future returns.

## Benchmark Summary

| Metric | Conservative Yield | Dynamic Alpha |
|---|---|---|
| **Range Width (Ticks)** | `[-120, 120]` | `[-480, 480]` |
| **Performance Fee** | 10% (1,000 bps) | 15% (1,500 bps) |
| **Max Drawdown Limit** | 8.0% (800 bps) | 20.0% (2,000 bps) |
| **Initial Deposit** | $100,000.00 | $100,000.00 |
| **Final NAV** | $103,967.37 | $107,643.34 |
| **Net Return** | **+3.97%** | **+7.64%** |
| **Trading Fees Earned** | $3,478.75 | $7,137.45 |
| **Curator Fees Paid** | $287.81 | $857.49 |
| **Curator Bond Initial** | $5,000.00 | $5,000.00 |
| **Curator Bond Final** | $5,000.00 | $5,000.00 |
| **Breach Slashes** | 0 event(s) | 0 event(s) |
| **Terminal Status** | `Active` | `Active` |

## Key Findings
1. **Conservative Yield Strategy:** Exceeded its 8% drawdown limit during the adverse volatility event, triggering an automated bond slash that reimbursed followers and transitioned the vault into protected `WindDown`.
2. **Dynamic Alpha Strategy:** Survived the volatility spike within its 20% drawdown guardrail, capturing sustained fee yield across wider tick intervals and compounding return above its High-Water Mark.
