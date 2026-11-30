---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-ui": patch
---

Rename the model routing categories `direct`, `fixed_steps` and `adaptive` to `conversational`, `multi_step` and `long_horizon`. Each category description now stands on its own, without referring to another category. `TRUEFOUNDRY_MODEL_ROUTING` `categories` takes the new keys.
