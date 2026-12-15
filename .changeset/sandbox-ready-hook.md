---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Add an `onSandboxReady` hook to the Daytona sandbox provider. It runs after a sandbox is created, resumed or re-attached, before the operation continues, and never fails the operation. The server can use it to join sandboxes to a Tailscale tailnet with single-use, ephemeral auth keys when `SANDBOX_TAILSCALE_OAUTH_CLIENT_ID`, `SANDBOX_TAILSCALE_OAUTH_CLIENT_SECRET` and `SANDBOX_TAILSCALE_TAGS` are set.
