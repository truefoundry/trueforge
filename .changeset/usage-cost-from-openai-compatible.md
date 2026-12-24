---
'@truefoundry/trueforge-core': patch
---

Record the cost OpenAI-compatible gateways report in `usage.cost` (for example OpenRouter), alongside the TrueFoundry gateway's `costInUSD`. The docs say where `total_cost_in_usd` comes from and that a direct provider key reports none.
