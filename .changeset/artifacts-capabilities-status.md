---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
---

Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
