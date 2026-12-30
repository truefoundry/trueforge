---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-sdk': patch
---

Slack channel secrets can be TrueFoundry secrets. In TrueFoundry mode the signing secret and bot token are `tfy-secret://` references to your secrets, and you need read access to them to save the channel. Other deployments still take the values themselves. Adds `GET /api/v1/secrets`.
