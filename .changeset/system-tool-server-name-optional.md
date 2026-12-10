---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge': patch
---

`server_name` on built-in tool info is optional, so tool calls saved before it was added still validate. New tool calls always include it.
