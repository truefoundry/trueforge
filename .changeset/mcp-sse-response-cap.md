---
"@truefoundry/trueforge-core": patch
---

Fail an MCP tool call at once when its SSE response exceeds the size cap, instead of hanging until the request timeout, and cap results a resumable server replays over GET.
