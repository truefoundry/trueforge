---
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge-sdk": patch
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Tool calls made from inside a Code Mode script now ask for approval instead of being refused. A gated
call parks the script, raises an approval card naming the sandbox run that made it, and resumes with
the user's answer. The decision is made only on the host: the sandbox MCP client no longer runs its
own destructive-tool check, and the new `CODE_MODE_APPROVALS_ENABLED` flag (default off) turns the
wait on. The Sandbox owns the approval broker and enable flag; the orchestrator drains, settles, and
cancels through that shared reference.

A refused call is an answer rather than a failure, so `call_tool` returns a `ToolCallDenied` instead
of raising: its `cause` separates a person's "no" from a wait that timed out, and a tool that ran and
genuinely broke still raises. The card counts down to the deadline so it is clear how long is left to
answer, and reads as expired once it passes. Approving a tool for the session also clears any other
calls already waiting on that tool. `tool.approval_required` gained `sandbox_source_tool_call_id` and
`expires_at`, and its `tool_calls` may now carry a whole tool call rather than a reference, since no
model message names a harness-minted call.

A gated call waits `CODE_MODE_APPROVAL_TIMEOUT_MS` (default 1 minute) for an answer. The sandbox run
waiting on it now outlives the whole wait, covering the decision window and the MCP call an allow
replays, so it is no longer killed before the answer lands; an operator who configured a longer
`exec_timeout_ms` keeps it. The default `exec_timeout_ms` is also raised from 1 minute to 2 minutes.
