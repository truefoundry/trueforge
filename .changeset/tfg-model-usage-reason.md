---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Tag every gateway model call with `tfg.usage_reason` (`session`, `compaction` or `auto_selection`) alongside `tfg.thread_id`. Replaces the `tfg.compaction` tag.
