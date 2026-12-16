---
'@truefoundry/trueforge': patch
---

Add `POSTGRES_CONNECTION_TIMEOUT_MS` so the Postgres connection timeout can be configured independently of `POSTGRES_STATEMENT_TIMEOUT_MS` for the app pool and migrations.
