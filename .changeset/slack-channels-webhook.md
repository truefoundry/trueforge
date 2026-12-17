---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Slack channels receive events: `POST /api/v1/webhooks/slack` verifies and classifies @mentions, direct messages and thread replies for the channel's Slack app (no agent turn yet). The Slack manifest gains `team_id`, checked with Slack together with the app and bot token when saved, and `continues_conversation` to keep answering a thread without another mention.
