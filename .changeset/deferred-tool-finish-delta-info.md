---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge": patch
---

Emit resolved MCP tool info for deferred `call_tool` invocations on their finish stream delta and persist the resolved tool info on the final `model.message` event.
