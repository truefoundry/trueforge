---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

A turn started from a channel message no longer pauses for input that a channel cannot collect:

- Tools that need approval are denied automatically. Tools already allowed for the session still run.
- The agent does not get the `ask_user_question` tool.
- A tool call to an MCP server that is not authenticated tells the agent so. A server whose tools are preloaded still pauses the turn.

The turn keeps these rules when it is resumed after a restart; they are stored in the turn snapshot, so no database migration is needed. Turns started from the UI, the API, or a schedule behave as before.

For custom hosts: `createTurn` takes `user_input_policy`, `resolveAgentDefinition` receives `userInputPolicy`, and a session store must keep the fields of `user_input_policy` on the turn snapshot.
