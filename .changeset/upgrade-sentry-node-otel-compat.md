---
"@truefoundry/trueforge": patch
---

Upgrade `@sentry/node` to 11.23.0 so it works with the OpenTelemetry 1.10 API that the server now pins. `@sentry/node` 10.x pulled in OpenTelemetry SDK 2.x packages whose peer range excludes `@opentelemetry/api` 1.10, which could leave Sentry's tracing setup inactive.
