---
'@truefoundry/trueforge': patch
---

Split the object store from artifacts in server config. `S3_CONFIG` becomes `OBJECT_STORE_SETTINGS`, a JSON object with `type` and `uri` (`s3://<bucket>[/<prefix>]`; the prefix defaults to `trueforge`). `ARTIFACTS` becomes `ARTIFACTS_ENABLED` and `ARTIFACTS_TENANT_ALLOWLIST`; the per-version limits are fixed at 25 files and 25 MB.
