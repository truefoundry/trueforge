---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Tag gateway model calls with `tfg.model_selection` (`auto` or `fixed`). Routing ownership is `autoRouted`.

Store request and response bodies for global model calls only when `TRUEFOUNDRY_GLOBAL_MODEL_LOGGING_ENABLED` is true.
