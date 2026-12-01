---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Auto mode describes each category by the conversation's recent work, and moves the root thread to a lower category than its last turn's only when the decision model is at least 0.6 sure; moving up is immediate. `TRUEFOUNDRY_MODEL_ROUTING` takes optional `conversation` and `task` prompts (`instructions`, `categories`) and `move_down_confidence`, replacing the shared `categories`.
