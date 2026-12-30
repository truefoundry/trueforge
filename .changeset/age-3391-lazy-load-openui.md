---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Lazy-load the OpenUI fence renderer and its stylesheet so `@openuidev/*`, `recharts`, and OpenUI CSS stay off the initial chat bundle until an `openui` fence renders.
