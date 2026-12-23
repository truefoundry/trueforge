---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
---

The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected.

Hosts with their own `modelCatalog` must now return `properties.autoRouting` on provider and catalog models; without it, the page shows Auto routing as unavailable for those models.
