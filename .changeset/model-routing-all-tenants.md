---
"@truefoundry/trueforge": patch
---

Enable model routing for every tenant with `all_tenants: "on"` in `TRUEFOUNDRY_MODEL_ROUTING`. A tenant entry of `enabled: "off"` still excludes that tenant. Omitting `all_tenants` keeps the per-tenant allowlist. Optional `decision_model.base_url` calls that endpoint with `api_key` and does not contact ServiceFoundry.
