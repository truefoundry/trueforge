---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Add agent channels: people who can manage an agent can connect a Slack app to it through `/api/v1/channels` (create, list, get, update, delete, with credentials redacted on read). Deleting an agent deletes its channels.
