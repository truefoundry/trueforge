---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-sdk': patch
---

Channels: `status` moves from the Slack manifest to the channel, and a new channel-level `self_subscribe` (default `false`) decides whether `start_thread` follows the thread it starts. When it is off, the agent is told it does not follow threads it starts.
