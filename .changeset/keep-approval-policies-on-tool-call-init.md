---
'@truefoundry/trueforge-core': patch
---

A tool approved for the session, or for a number of minutes, now keeps that approval across later turns. An MCP server that first connects on a tool call, rather than on preload, recorded its connection without the tool's stored approval policies, which erased them from the session and made the next turn ask for approval again.
