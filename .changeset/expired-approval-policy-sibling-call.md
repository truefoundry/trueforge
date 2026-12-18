---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Fix turns failing with "Unreachable" when an `allow_session` approval expires while the turn is paused on another tool call. The call whose approval expired is not run, and the model is told to call the tool again to request approval.
