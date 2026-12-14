---
"@truefoundry/trueforge-core": patch
---

Only call Daytona `sandbox.recover()` for `error` sandboxes marked recoverable; wait for in-progress Daytona transitions before starting a sandbox; delete unrecoverable error sandboxes and throw `SandboxNotAvailableError` so callers recreate them; fail fast on `build_failed`.
