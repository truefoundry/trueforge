---
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-core": patch
---

Add agent triggers: `/api/v1/triggers` binds a Slack app to an agent, and `/api/v1/channels/slack/events` turns its mentions, DMs and replies in subscribed threads into turns on a per-thread session. Sessions gain a `trigger` source.
