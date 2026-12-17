---
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

In TrueFoundry mode, Settings > Models now lets an admin choose which platform models TrueForge may use. `+ Add Models` opens a provider and model picker, and each row has a remove button with a confirmation. The chosen subset limits New Chat, the Agent builder and Auto routing candidates. Auto is configured on the same provider-grouped rows as in standalone mode, with the Use-in-Auto switch and tier columns. Saved models the platform no longer lists show "Unavailable in TrueFoundry" and can still be removed. `AgentBuilderServer.getModels` accepts `{ includeDisallowed }`, and tenant configuration carries `allowedModels`.
