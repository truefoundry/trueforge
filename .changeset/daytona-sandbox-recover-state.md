---
"@truefoundry/trueforge-core": patch
---

Handle Daytona sandbox states explicitly when resuming: call `recover()` only for recoverable `error` sandboxes, delete and throw `SandboxNotAvailableError` for unrecoverable `error` and `destroying`/`destroyed` sandboxes so callers recreate them, wait via `waitUntilStarted()` for in-progress starts, call `start()` for `stopped`/`paused`/`archived` sandboxes, and fail fast on `build_failed` and other non-resumable states.
