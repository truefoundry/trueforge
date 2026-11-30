---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Auto mode routes the root thread on the last few exchanges and their topic, not only the latest user message, and the `basic` category describes the conversation's work rather than a single request. A simple follow-up on a hard topic no longer drops the conversation to a lower category; it moves lower when simpler requests repeat, or when a new topic starts. `TRUEFOUNDRY_MODEL_ROUTING` takes optional `instructions` (`conversation`, `task`) to override what the decision model is asked for the root thread and for subagents.
