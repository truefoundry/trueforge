---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Make `AgentSpecSchema`, `RuntimeConfigSchema`, and nested manifest schemas strict so unknown or misspelled keys are rejected instead of silently dropped, while keeping persisted DB manifest reads lenient for legacy keys.
