---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Shell commands are classified before they run. A decision model sees the thread's earlier `exec` calls and judges only the pending command. A later read such as `ls` is not sent for approval just because an earlier command was dangerous. Writing or reading a script is safe only when the script itself is safe. Deleting one unimportant local file is allowed. MCP tool calls made from a script are approved on their own, so they are not a reason to require `exec` approval. Earlier command output keeps a short start and end, so a long MCP dump does not force review of a later local script. A command joined by `&&` is judged as one command, so later steps are scored with the shell state earlier steps set. A command that is not clearly safe, or is otherwise hard to bind to the file it will run, raises the normal approval card instead of running. When an `exec` is sent for approval, its `tool.approval_required` call keeps the usual ref and adds `decision` with the model's confidence, so later metadata can be added there. A denied command returns an error tool result. Approving `exec` for this session or for 10 minutes skips later classification for every shell command on that sandbox, and the approval card warns that any exec can then run without asking. The allow is kept for later turns the same way as other tool approvals. Tuned with `EXEC_APPROVAL_MIN_CONFIDENCE`. Tenants with no decision model configured keep running `exec` ungated.
