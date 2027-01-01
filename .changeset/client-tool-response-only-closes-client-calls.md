---
'@truefoundry/trueforge-core': patch
---

Reject a `user.tool_response` unless its `tool_call_id` is a pending client-side tool call, so it can no longer close an approval-gated server tool call without running it.
