---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Ignore oversized `sandbox_artifacts` fences (> 8 KiB) so malformed input cannot trigger quadratic parsing in the browser.
