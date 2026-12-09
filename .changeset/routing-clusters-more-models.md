---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
