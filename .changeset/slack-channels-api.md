---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Add agent channels: tenant admins can connect a Slack app to an agent through `/api/v1/channels` (create, list, get, update, delete, with credentials redacted on read). Deleting an agent is rejected while it has an active channel.
