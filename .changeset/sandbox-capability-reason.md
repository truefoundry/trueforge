---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Include `data.sandbox.reason` on `GET /api/v1/capabilities` when the sandbox is disabled, naming missing local sandbox packages, unsupported hosts, pending sandbox images, or unconfigured providers. Update `data.skill.reason` to match when the local sandbox fallback is unavailable.
