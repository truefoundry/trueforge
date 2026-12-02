---
'@truefoundry/trueforge': patch
---

`pnpm dev` no longer applies Postgres migrations on startup; run `pnpm migrate` explicitly. Set `RUN_MIGRATIONS=true` to migrate on every development boot. Production startup still migrates unless `RUN_MIGRATIONS=false`.
