---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Add E2B as a sandbox provider, selectable beside Daytona through the sandbox-provider settings API. Environments build E2B templates from the release sandbox image, sandboxes pause and resume between turns, and Code Mode connects through E2B's sandbox-bound traffic token. Supports self-hosted E2B through an optional `domain`. Environment secrets use a new optional `injection` (header and prefix) that E2B's egress proxy writes on requests to the secret's hosts; it needs E2B's secrets backend.
