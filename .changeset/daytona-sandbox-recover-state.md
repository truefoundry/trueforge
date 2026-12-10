---
"@truefoundry/trueforge-core": patch
---

Only call Daytona `sandbox.recover()` when `sandbox.state === 'error'` and `sandbox.recoverable === true`; delete unrecoverable error sandboxes and throw `SandboxNotAvailableError` so callers recreate them, and fail fast on `build_failed`.
