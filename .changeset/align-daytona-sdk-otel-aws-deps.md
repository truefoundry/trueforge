---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Upgrade the Daytona sandbox SDK (`@daytona/sdk`) to 0.240.0 and align its OpenTelemetry and AWS S3 dependencies with it. Daytona now shares the server's OpenTelemetry API instance, so its traces and metrics use the same meter and tracer, and the S3 client satisfies the peer range of `@aws-sdk/lib-storage`.
