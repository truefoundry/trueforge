---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge': patch
---

Built-in tool calls now always include the name of the server that provides them. Older saved calls are backfilled from their stored context.
