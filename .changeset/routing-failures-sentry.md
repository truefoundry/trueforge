---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Auto routing failures are now reported to Sentry: a root thread where routing picked no model, a failed decision-model call, a sub-agent that falls back to the root's model (as a warning), and a resumed auto thread with no saved model.
