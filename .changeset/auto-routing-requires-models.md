---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge-sdk': patch
---

Auto model routing can only be turned on with a valid candidate model list. New tenants start with it off, the server refuses to turn it on without a valid list, and the settings switch now reveals the list with a Save button that turns Auto on together with the models.
