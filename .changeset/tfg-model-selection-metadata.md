---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Tag gateway model calls with `tfg.model_selection` (`auto` or `fixed`). Routing ownership is `autoRouted`.

Store decision-model request and response bodies only for tenants in `TRUEFOUNDRY_MODEL_ROUTING.tenant_ids_with_logging_enabled`.
