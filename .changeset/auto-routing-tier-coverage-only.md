---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge-sdk": patch
---

Auto no longer needs at least 3 candidate models. Any list of up to 10 models is accepted as long as together they cover every routing tier, so one model that covers all four tiers is enough. This applies to saved agents (`model.candidate_models`) and to the tenant's Auto settings (`auto_model_routing.candidate_models`). Turning Auto on still needs a non-empty list, and the settings list still can't be cleared once saved.
