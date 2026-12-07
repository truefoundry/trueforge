---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Model call metadata carries `tfg.usage_reason` (`session`, `compaction` or `auto_selection`) alongside `tfg.thread_id`; when `metadata` is set it must include both. Replaces the `tfg.compaction` tag. `AgentMetadata` now requires those two tags.
