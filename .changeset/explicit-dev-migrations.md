---
'@truefoundry/trueforge': patch
---

`pnpm dev` no longer applies Postgres migrations on startup; run `pnpm migrate` explicitly. Production startup continues to apply Postgres migrations automatically.
