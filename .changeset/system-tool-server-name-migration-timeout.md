---
'@truefoundry/trueforge': patch
---

The system-tool server name backfill can run longer than the shared Postgres statement timeout, so that migration allows ten minutes per statement.
