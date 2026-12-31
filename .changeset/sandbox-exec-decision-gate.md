---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Shell commands are classified before they run. A decision model sees the thread's earlier `exec` calls and judges only the pending command. Most commands are treated as safe, including reading, writing, and deleting files inside the sandbox. Writing or running a script is judged by what that script would do. A command that runs a script whose contents are not known asks for approval even when the decision model would allow it. A command raises the normal approval card when it makes a destructive change outside the sandbox, tries to escape the sandbox, sends credentials or private data out, or hides what it does. MCP tool calls made from a script are approved on their own, so they are not a reason to require `exec` approval. Earlier command output keeps a short start and end. Each classified command records a `tool.auto_approval_review` event whose `review` holds the decision (`allow` or `ask_for_approval`) and the model's confidence. A denied command returns an error tool result. Approving `exec` for this session or for 10 minutes skips later classification for every shell command on that sandbox, and the approval card warns that any shell command can then run without asking. The allow is kept for later turns the same way as other tool approvals. Tuned with `EXEC_APPROVAL_MIN_CONFIDENCE`. Tenants with no decision model configured keep running `exec` ungated. `TurnResourceResolver` takes a `decisionModel` shared by model routing and exec approval, and an optional `execApprovalMinConfidence`. `modelRouting` no longer takes its own `classifier`.
