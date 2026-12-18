---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Artifact push, pull, list, and update calls now report `tfg_artifact_operations_total` and `tfg_artifact_operation_duration_seconds` by operation and outcome on `GET /metrics`.
