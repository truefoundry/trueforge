---
'@truefoundry/trueforge': patch
---

Remove `TRUEFOUNDRY_MEMORY_TENANT_ALLOWLIST`. In TrueFoundry mode, the shared memory provider is now available to every tenant while `TRUEFOUNDRY_MEMORY_ENABLED` is on, and each tenant's memory switch still controls whether memory is used.