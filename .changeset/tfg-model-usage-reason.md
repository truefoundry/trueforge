---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Model calls take a required `metadata` argument that carries `tfg.thread_id` and `tfg.usage_reason` (`session`, `compaction` or `auto_selection`), plus any other tag. Replaces the `tfg.compaction` tag and removes `metadata` from `LLMRequestOptions`.
