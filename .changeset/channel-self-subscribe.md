---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-sdk': patch
---

Channels: `status` moves from the Slack manifest to the channel, and the Slack manifest gains `self_subscribe` (default `false`), which subscribes to responses on threads started by the agent.
