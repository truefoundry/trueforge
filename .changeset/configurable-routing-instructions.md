---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Auto mode asks the decision model which category of model should continue the root conversation, so simple questions after hard work keep its category until the user has clearly moved on. `TRUEFOUNDRY_MODEL_ROUTING` takes optional `instructions` (`conversation`, `task`) to override what the decision model is asked for the root thread and for subagents.
