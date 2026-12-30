---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

A turn started from a channel message no longer pauses for input that a channel cannot collect:

- Tools that need approval are denied automatically. Tools already allowed for the session still run. A Code Mode script gets `ToolCallDenied` with cause `auto_response`.
- The agent does not get the `ask_user_question` tool.
- A tool call to an MCP server that is not authenticated tells the agent so. For a server whose tools are preloaded, the turn fails instead.

The turn keeps these rules when it is resumed after a restart; they are stored in the turn snapshot, so no database migration is needed. Turns started from the UI, the API, or a schedule behave as before.

Internally, a denied approval is no longer reported as a tool error. The agent sees the same message, but the tool-call metric now counts denials, including a user's, as `denied` instead of `tool_error`. A Code Mode approval that expires, or whose run or turn ends first, is recorded as that outcome instead of as a denial; scripts still get `ToolCallDenied` with the same `cause`.

For custom hosts: `createTurn` takes `user_input_policy`, `resolveAgentDefinition` receives `userInputPolicy`, and a session store must keep the fields of `user_input_policy` on the turn snapshot.
