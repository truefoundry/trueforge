---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Bump `session.updated_at` on every turn status transition (including resuming a paused turn) across Postgres, SQLite, and `InMemorySessionStore`.
