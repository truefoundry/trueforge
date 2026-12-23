---
"@truefoundry/trueforge-core": patch
---

Retry HTTP 529 (Anthropic overloaded_error) on model and outbound requests like other not-processed statuses.
