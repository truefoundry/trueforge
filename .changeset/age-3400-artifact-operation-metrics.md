---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Artifact push, pull, list, and update calls now report `tfg_artifact_operations_total` and `tfg_artifact_operation_duration_seconds` on `GET /metrics`. The `outcome` label separates `success`, `rejected` (caller error), `storage_error` (object store), `transfer_error` (sandbox upload or download), and `error`.
