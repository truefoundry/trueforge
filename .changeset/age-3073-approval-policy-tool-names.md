---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Tool approval policies that name a tool the MCP server does not have are now rejected once the server's tool list is known. Policies sent before then are still accepted, and unknown tools are dropped when the list arrives.
