---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Shell commands are classified before they run. A decision model sees the thread's earlier `exec` calls and judges only the pending command. A later read such as `ls` is not sent for approval just because an earlier command was dangerous. A command that is not clearly safe, or is compound or otherwise hard to bind to the file it will run, raises the normal approval card instead of running. A denied command returns an error tool result. Approving `exec` for this session or for 10 minutes skips later classification for every shell command on that sandbox, and the approval card warns that any exec can then run without asking. The allow is kept for later turns the same way as other tool approvals. Tuned with `EXEC_APPROVAL_MIN_CONFIDENCE`. Tenants with no decision model configured keep running `exec` ungated.
