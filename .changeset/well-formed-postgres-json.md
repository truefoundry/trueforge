---
"@truefoundry/trueforge": patch
---

Sanitize PostgreSQL JSON writes containing lone UTF-16 surrogates or NUL characters so turn persistence no longer fails.
