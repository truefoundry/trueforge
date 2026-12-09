---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
---

Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
