---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge': patch
---

Built-in tool calls now include the name of the group that provides them. Older saved calls without that name are backfilled where their source metadata is available.
