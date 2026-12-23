---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
---

The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected. In TrueFoundry mode, saving or removing models no longer lists the providers again, so it doesn't wait for a second gateway read.
