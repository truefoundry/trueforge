---
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge-sdk": patch
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Tool calls made from inside a Code Mode script now ask for approval instead of being refused. A
gated call parks the script, raises an approval card naming the sandbox run that made it, and
resumes with the user's answer. A refused call is an answer rather than a failure, so `call_tool`
returns a `ToolCallDenied` instead of raising: its `cause` separates a person's "no" from a wait
that timed out, and a tool that ran and genuinely broke still raises. The card counts
down to the deadline so it is clear how long is left to answer, and reads as expired once it passes.
Approving a tool for the session also clears any other calls already waiting on that tool. `tool.approval_required`
gained `source_tool_call_id` and `expires_at`, and its `tool_calls` may now carry a whole tool call
rather than a reference, since no model message names a harness-minted call.

The approval window now fits inside the sandbox run waiting on it. The default sandbox command exec
timeout (`exec_timeout_ms`) is raised from 1 minute to 2 minutes, and `CODE_MODE_APPROVAL_TIMEOUT_MS`
defaults to 90 seconds instead of 2 minutes, leaving 30 seconds to run the approved call. Previously
the run was killed before the window closed and the approved call never happened. Operators with an
explicit `exec_timeout_ms` keep their value.
