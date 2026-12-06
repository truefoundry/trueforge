---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-sdk': patch
---

Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.
