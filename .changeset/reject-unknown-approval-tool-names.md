---
'@truefoundry/trueforge-core': patch
---

Reject a tool name in `require_approval_for_tools` that the MCP server does not have, on listing and on every call path (deferred servers and Code Mode included), instead of silently leaving the real tool without approval.
