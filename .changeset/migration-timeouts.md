---
"@truefoundry/trueforge": patch
---

Add a separate Postgres statement timeout for migrations (`POSTGRES_MIGRATION_STATEMENT_TIMEOUT_MS`, default 60000) so migration and app pool query timeouts can be configured independently.
