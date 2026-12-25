---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Feature-flag agent channels behind `CHANNELS_ENABLED` (default `false`): while off, the Slack webhook acknowledges events without starting a turn and turns do not get channel tools, while `/api/v1/channels` stays available. `GET /api/v1/capabilities` now reports `channels.enabled`.
