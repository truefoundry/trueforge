---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

`tfg_artifact_operation_duration_seconds` now reports a 403 or 404 from S3 during a sandbox upload or download as `storage_error`, and its push and pull failure series start at 0 so alerts catch the first failure.
