---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

In turns started from a channel message, the agent no longer gets the `ask_user_question` tool, and a tool call to an MCP server that is not authenticated tells the agent so instead of pausing the turn. A server whose tools are preloaded still pauses the turn when it needs authentication.
