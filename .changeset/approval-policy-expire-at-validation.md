---
'@truefoundry/trueforge-core': patch
---

Reject a `user.tool_approval_policy` whose `expire_at` is not an ISO 8601 timestamp with a timezone. Such a value was accepted, then never applied, so the tool kept asking for approval.
