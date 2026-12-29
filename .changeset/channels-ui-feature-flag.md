---
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Hide Chat Channels UI (agent details tab, overview card, and Agents Registry column) unless `capabilities.channels.enabled` is `true`. Hosts with a custom `channels` server must now report this flag to show channels.
