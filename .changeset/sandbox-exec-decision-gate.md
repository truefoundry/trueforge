---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Shell commands can be classified before they run. With `EXEC_APPROVALS_ENABLED` on, a decision model sees the thread's earlier `exec` calls and the contents of any file the pending command names, and a command that is not clearly safe raises the normal approval card instead of running. A denied command returns an error tool result. Tuned with `EXEC_APPROVAL_MIN_CONFIDENCE` and `EXEC_APPROVAL_CONTEXT_MAX_CHARS`; off by default, and it needs model routing for the tenant.
