---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Deduplicate and merge pending MCP authentication servers across parallel tool calls and concurrent sub-agents so each server appears once in the authentication prompt.
