---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Code Mode approvals are always on: a script that calls an approval-gated tool waits for the user's decision instead of being refused. The `CODE_MODE_APPROVALS_ENABLED` flag is removed, and `Sandbox` no longer takes `codeModeApprovalsEnabled`.
