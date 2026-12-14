---
'@truefoundry/trueforge': patch
---

Split the object store from artifacts in server config and the Helm chart. `S3_CONFIG` becomes `OBJECT_STORE_PROVIDER` and `OBJECT_STORE_SETTINGS` (the key prefix now defaults to `trueforge`). `ARTIFACTS` becomes `ARTIFACTS_ENABLED`, `ARTIFACTS_TENANT_ALLOWLIST` and `ARTIFACTS_SETTINGS`. The chart adds `configs.objectStore` and `configs.artifacts`.
