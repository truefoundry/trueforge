---
'@truefoundry/trueforge': patch
---

The auto-routing classifier call keeps the `tfg.model_type` tag the router sets. The decision-call wrapper used to drop every tag except `tfg.thread_id`.
