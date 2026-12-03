---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Tag every gateway model call with `tfg.model_usage_reason` (`session`, `compaction` or `auto_selection`). Replaces the `tfg.compaction` tag.
