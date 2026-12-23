---
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
"@truefoundry/trueforge-ui": patch
---

Persist TrueFoundry tenant model selection in `model_provider` rows via `/api/v1/settings/model-providers` and expose gateway models via `GET /api/v1/catalogs/model-providers`. With no stored selection, `GET /api/v1/settings/model-providers` returns an empty list while every gateway model stays accessible. Selected models the gateway no longer offers are listed in `unavailable_models` beside `manifest`.
