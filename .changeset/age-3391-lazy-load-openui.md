---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Lazy-load the OpenUI fence renderer so `@openuidev/*`, `recharts`, and related dependencies stay off the initial chat bundle until an `openui` fence renders.
