---
'@truefoundry/trueforge-core': patch
---

A tool approved for the session, or for a number of minutes, now keeps that approval across later turns. When an MCP server first connected while running a tool, it recorded that connection without the tool's stored approval policies, which erased them from the session and made the next turn ask for approval again. This hit servers reached through deferred tool loading, where the tools are discovered on demand rather than preloaded.
